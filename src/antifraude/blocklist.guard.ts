import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { RedisService } from '../redis/redis.service';

/** Codigo del 403 de bloqueo. El socio lo ve y Antifraude lo ignora. */
export const CODIGO_ACTOR_BLOQUEADO = 'ACTOR_BLOQUEADO';

/** Prefijo de la blocklist en el Redis compartido. */
const PREFIJO = 'blocklist:';

/**
 * ASR de seguridad/deteccion (Martin) · respuesta al sondeo de alcance.
 *
 * Es el PRIMER chequeo de toda peticion del socio. Se registra como APP_GUARD
 * en antifraude.module.ts, y no con @UseGuards en los controllers, por dos
 * razones:
 *
 *  1. Nest ejecuta los guards GLOBALES antes que los de controller, asi que
 *     corre antes del RateLimiterGuard y del ValidadorSocioGuard sin tocar el
 *     orden del @UseGuards de nadie. Un socio bloqueado no consume cuota ni
 *     llega a resolverse contra Redis.
 *  2. Cubre tambien /originaciones (src/originaciones es del ASR de
 *     escalabilidad) sin modificar ese modulo.
 *
 * El bloqueo lo escribe bloqueos.consumer.ts al recibir
 * antifraude.ActorBloqueado. Como la clave vive en el Redis COMPARTIDO, las dos
 * replicas la ven a la vez: por eso el bloqueo vale para el 100 % de replicas y
 * no hace falta propagar nada entre instancias.
 *
 * FAIL-OPEN si Redis no responde, igual que el rate limiter y al contrario del
 * ValidadorSocioGuard: esta es una tactica de deteccion, no de autorizacion. Si
 * Redis se cae, el ASR de seguridad de base (mTLS + alcance + audit log) sigue
 * en pie; tumbar la API entera porque no se puede consultar la blocklist seria
 * peor que dejar pasar a un socio bloqueado durante la caida.
 *
 * ANTIFRAUDE_ENABLED=false lo apaga sin cambiar la imagen: es la corrida base
 * del experimento (mismo patron que RATE_LIMIT_ENABLED).
 */
@Injectable()
export class BlocklistGuard implements CanActivate {
  private readonly logger = new Logger(BlocklistGuard.name);
  private readonly habilitado: boolean;

  constructor(
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    this.habilitado =
      config.get<string>('ANTIFRAUDE_ENABLED', 'true') === 'true';
    this.logger.log(
      `Chequeo de blocklist ${this.habilitado ? 'ACTIVO' : 'APAGADO (corrida base)'}`,
    );
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.habilitado) return true;
    if (context.getType() !== 'http') return true;

    const request = context.switchToHttp().getRequest<Request>();
    const socioId = request.headers['x-socio-id'];
    // Sin socio no hay a quien bloquear: el 401 lo sigue dando el
    // ValidadorSocioGuard, igual que hace el rate limiter.
    if (typeof socioId !== 'string' || socioId.trim() === '') return true;

    let bloqueo: string | null = null;
    try {
      bloqueo = await this.redis.get(`${PREFIJO}${socioId}`);
    } catch (error) {
      this.logger.error(`Blocklist sin Redis (fail-open): ${String(error)}`);
      return true;
    }

    if (bloqueo) {
      this.logger.warn(
        `Socio ${socioId} BLOQUEADO intento ${request.method} ${request.path}`,
      );
      // Cuerpo objeto (no string) para que lleve el codigo: AuditoriaFilter
      // devuelve los objetos tal cual, asi que el socio ve el `codigo` y
      // publicarRechazo lo usa para NO publicar este 403.
      throw new ForbiddenException({
        statusCode: 403,
        codigo: CODIGO_ACTOR_BLOQUEADO,
        message: 'Actor bloqueado por sondeo de alcance',
      });
    }
    return true;
  }
}
