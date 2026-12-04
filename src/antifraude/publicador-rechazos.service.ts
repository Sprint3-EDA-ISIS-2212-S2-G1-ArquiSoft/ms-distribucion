import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PublicadorEventosService } from '../eventos/publicador-eventos.service';
import { crearSobre, Sobre } from '../eventos/sobre';
import {
  AccesoRechazadoData,
  MotivoRechazo,
  TIPO_ACCESO_RECHAZADO,
} from './eventos-antifraude';

/** Tope de la cola de reintentos: por encima se descarta el mas viejo. */
const MAX_PENDIENTES = 1000;

/** Espera antes de cada reintento (ms). Tras el ultimo, se descarta. */
const BACKOFF_MS = [100, 500, 2000];

/**
 * ASR de seguridad/deteccion (Martin) · publicacion de rechazos.
 *
 * Publica distribucion.AccesoRechazado por cada 403, en FIRE-AND-FORGET.
 *
 * Por que no se espera la publicacion: el 403 del socio no puede depender de
 * SNS. La medida del ASR de base es p95 < 500 ms a 75 TPS, y esperar un
 * PublishCommand (con maxAttempts 3) agregaria cientos de ms a cada rechazo y
 * convertiria una caida de SNS en un 503 que taparia el 403 real. Mismo
 * razonamiento, y mismo patron, que el registro en Auditoria de
 * auditoria.filter.ts y que la escritura de cache-clientes.service.ts.
 *
 * `publicar()` NO es async a proposito: no devuelve una promesa que alguien
 * pueda esperar por error. Lo que hace es encolar y volver.
 *
 * Reintento en memoria, acotado: si SNS falla, se reintenta 3 veces con
 * backoff. No es un outbox (Distribucion no tiene base relacional, ver ADR):
 * si el proceso muere con pendientes, esos rechazos se pierden. Es aceptable
 * porque un rechazo perdido solo retrasa la deteccion (el atacante sigue
 * sondeando y generando mas), mientras que bloquear la respuesta la degradaria
 * siempre.
 */
@Injectable()
export class PublicadorRechazosService implements OnModuleDestroy {
  private readonly logger = new Logger(PublicadorRechazosService.name);
  private readonly topicArn?: string;
  private readonly habilitado: boolean;
  private pendientes = 0;
  private descartados = 0;
  private publicados = 0;
  private vivo = true;

  constructor(
    config: ConfigService,
    private readonly publicador: PublicadorEventosService,
  ) {
    this.topicArn = config.get<string>('SNS_TOPIC_ACCESO_RECHAZADO_ARN');
    this.habilitado =
      config.get<string>('ANTIFRAUDE_ENABLED', 'true') === 'true' &&
      !!this.topicArn;
    if (!this.habilitado) {
      this.logger.warn(
        'Publicacion de AccesoRechazado APAGADA (ANTIFRAUDE_ENABLED=false o falta SNS_TOPIC_ACCESO_RECHAZADO_ARN)',
      );
    }
  }

  /** Encola y vuelve. Nunca lanza: el 403 del socio no se ve afectado. */
  publicar(opciones: {
    socioId: string;
    endpoint: string;
    recursoId: string | null;
    motivo: MotivoRechazo;
    correlationId: string;
  }): void {
    if (!this.habilitado || !this.vivo) return;
    if (this.pendientes >= MAX_PENDIENTES) {
      this.descartados++;
      if (this.descartados % 100 === 1) {
        this.logger.warn(
          `Cola de rechazos llena (${MAX_PENDIENTES}); descartados ${this.descartados}`,
        );
      }
      return;
    }

    const sobre = crearSobre<AccesoRechazadoData>({
      type: TIPO_ACCESO_RECHAZADO,
      producer: 'distribucion',
      actor: opciones.socioId,
      correlationId: opciones.correlationId,
      data: {
        socioId: opciones.socioId,
        endpoint: opciones.endpoint,
        recursoId: opciones.recursoId,
        motivo: opciones.motivo,
      },
    });

    this.pendientes++;
    void this.enviarConReintento(sobre, 0).finally(() => {
      this.pendientes--;
    });
  }

  private async enviarConReintento(
    sobre: Sobre<AccesoRechazadoData>,
    intento: number,
  ): Promise<void> {
    try {
      await this.publicador.publicar(this.topicArn, sobre);
      this.publicados++;
    } catch (error) {
      if (intento >= BACKOFF_MS.length || !this.vivo) {
        this.logger.error(
          `AccesoRechazado ${sobre.eventId} descartado tras ${intento + 1} intentos: ${String(error)}`,
        );
        return;
      }
      await new Promise((r) => setTimeout(r, BACKOFF_MS[intento]));
      await this.enviarConReintento(sobre, intento + 1);
    }
  }

  /** Para /metricas y para el informe del experimento. */
  contadores(): { publicados: number; pendientes: number; descartados: number } {
    return {
      publicados: this.publicados,
      pendientes: this.pendientes,
      descartados: this.descartados,
    };
  }

  onModuleDestroy(): void {
    this.vivo = false;
  }
}
