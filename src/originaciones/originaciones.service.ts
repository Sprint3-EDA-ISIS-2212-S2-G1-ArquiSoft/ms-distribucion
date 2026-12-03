import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { CotizacionClient } from '../clients/cotizacion.client';
import { PublicadorEventosService } from '../eventos/publicador-eventos.service';
import { crearSobre, Sobre } from '../eventos/sobre';
import { RedisService } from '../redis/redis.service';
import { OriginarDto } from './dtos/originar.dto';
import {
  CreditoOriginadoData,
  OfertaGeneradaData,
  Originacion,
  TOPIC_CREDITO_ORIGINADO,
} from './originacion';

/** Mismo literal que usa ms-cotizacion: no revela nada del recurso ajeno. */
const NO_AUTORIZADO = 'No autorizado para este recurso';

const contadoresVacios = () => ({
  recibidas: 0,
  publicadas: 0,
  sincronas: 0,
  reintentosBanco: 0,
  fallosPublicacion: 0,
  ofertasRecibidas: 0,
});

/**
 * Originaciones hipotecarias (ASR de escalabilidad, sprint 3).
 *
 * ORIGINACION_MODO decide como se integra con Cotizacion, con la misma imagen:
 *  - eda  (por defecto): publica distribucion.CreditoOriginado en SNS y
 *         responde 202. Tactica: cola como amortiguador de carga.
 *  - sync (linea base):  llama POST /perfilamientos de Cotizacion y espera la
 *         oferta, que compite por las mismas instancias que la cotizacion en
 *         linea.
 *
 * El estado vive en Redis (Distribucion no tiene RDS): originacion:<id>.
 */
@Injectable()
export class OriginacionesService implements OnModuleDestroy {
  private readonly logger = new Logger('Originaciones');
  private readonly replica = hostname();
  private readonly modo: 'eda' | 'sync';
  private readonly topicArn?: string;
  private readonly ttl: number;
  private ventana = contadoresVacios();
  private readonly timer: NodeJS.Timeout;

  constructor(
    config: ConfigService,
    private readonly redis: RedisService,
    private readonly publicador: PublicadorEventosService,
    private readonly cotizacionClient: CotizacionClient,
  ) {
    this.modo =
      config.get<string>('ORIGINACION_MODO', 'eda') === 'sync' ? 'sync' : 'eda';
    this.topicArn = config.get<string>('SNS_TOPIC_CREDITO_ORIGINADO_ARN');
    this.ttl = Number(config.get<string>('ORIGINACION_TTL_S', '604800'));
    const segundos = Number(config.get<string>('METRICAS_INTERVALO_S', '10'));
    this.timer = setInterval(() => this.volcar(), segundos * 1000);
    this.timer.unref();
    this.logger.log(`Originaciones en modo ${this.modo.toUpperCase()}`);
  }

  get modoActual(): 'eda' | 'sync' {
    return this.modo;
  }

  async originar(
    dto: OriginarDto,
    socioId: string,
    correlationId?: string,
  ): Promise<Originacion> {
    this.ventana.recibidas++;
    const originacion: Originacion = {
      id: randomUUID(),
      socioId,
      referenciaCredito: dto.referenciaCredito,
      estado: 'PENDIENTE',
      modo: this.modo,
      recibidaEn: new Date().toISOString(),
    };
    const claveRef = this.claveReferencia(socioId, dto.referenciaCredito);

    // 1) Se escribe la originacion ANTES de reservar la referencia, para que
    //    cualquiera que encuentre la referencia encuentre tambien el registro.
    await this.guardar(originacion);

    // 2) Idempotencia del lado del banco: misma referencia => misma originacion.
    const reservada = await this.redis.setIfAbsentConTtl(
      claveRef,
      originacion.id,
      this.ttl,
    );
    if (!reservada) {
      await this.redis.borrar(this.clave(originacion.id));
      const existenteId = await this.redis.get(claveRef);
      const existente = existenteId ? await this.leer(existenteId) : null;
      if (existente) {
        this.ventana.reintentosBanco++;
        return existente;
      }
      throw new ServiceUnavailableException(
        'Originación en proceso, reintente',
      );
    }

    const data: CreditoOriginadoData = {
      originacionId: originacion.id,
      socioId,
      referenciaCredito: dto.referenciaCredito,
      documento: dto.documento,
      montoCredito: dto.montoCredito,
      plazoMeses: dto.plazoMeses,
      aceptaOpenData: dto.aceptaOpenData,
    };
    const sobre = crearSobre({
      type: TOPIC_CREDITO_ORIGINADO,
      producer: 'distribucion',
      actor: socioId,
      correlationId,
      data,
    });

    if (this.modo === 'sync') {
      return this.originarSincrono(originacion, sobre, claveRef);
    }

    // 3) Se responde 202 solo si SNS confirmo el mensaje (MessageId). Si no,
    //    se deshace todo y el banco recibe 503 para reintentar: nunca se
    //    acepta una originacion que no quedo en el broker.
    try {
      await this.publicador.publicar(this.topicArn, sobre);
      this.ventana.publicadas++;
      return originacion;
    } catch (error) {
      this.ventana.fallosPublicacion++;
      this.logger.error(
        `No se pudo publicar CreditoOriginado ${originacion.id}: ${String(error)}`,
      );
      await this.redis.borrar(this.clave(originacion.id), claveRef);
      throw new ServiceUnavailableException('Originaciones no disponible');
    }
  }

  /** Linea base del experimento: Distribucion espera a Cotizacion. */
  private async originarSincrono(
    originacion: Originacion,
    sobre: Sobre<CreditoOriginadoData>,
    claveRef: string,
  ): Promise<Originacion> {
    try {
      const oferta = await this.cotizacionClient.perfilar(
        sobre,
        originacion.socioId,
      );
      this.ventana.sincronas++;
      return this.registrarOferta(oferta);
    } catch (error) {
      await this.redis.borrar(this.clave(originacion.id), claveRef);
      throw error;
    }
  }

  async consultar(id: string, socioId: string): Promise<Originacion> {
    const originacion = await this.leer(id);
    if (!originacion) {
      throw new NotFoundException(`Originación ${id} no encontrada`);
    }
    if (originacion.socioId !== socioId) {
      this.logger.warn(
        `Socio ${socioId} intento leer la originacion ${id}, que no es suya`,
      );
      throw new ForbiddenException(NO_AUTORIZADO);
    }
    return originacion;
  }

  /**
   * Aplica una oferta a su originacion. Idempotente: si llega dos veces, la
   * segunda sobrescribe con los mismos datos.
   */
  async registrarOferta(oferta: OfertaGeneradaData): Promise<Originacion> {
    const originacion = await this.leer(oferta.originacionId);
    if (!originacion) {
      // Expiro o se borro: no hay nada que actualizar, el mensaje se descarta.
      throw new NotFoundException(
        `Originación ${oferta.originacionId} no encontrada`,
      );
    }
    const datosOferta: Originacion['oferta'] = {
      ofertaId: oferta.ofertaId,
      primaMensual: oferta.primaMensual,
      sumaAsegurada: oferta.sumaAsegurada,
      score: oferta.score,
      origenScore: oferta.origenScore,
      perfilDegradado: oferta.perfilDegradado,
      originadaEn: oferta.originadaEn,
      generadaEn: oferta.generadaEn,
    };
    const actualizada: Originacion = {
      ...originacion,
      estado: 'OFERTA_LISTA',
      oferta: datosOferta,
      ofertaRecibidaEn:
        originacion.ofertaRecibidaEn ?? new Date().toISOString(),
    };
    await this.guardar(actualizada);
    this.ventana.ofertasRecibidas++;
    return actualizada;
  }

  private async guardar(originacion: Originacion): Promise<void> {
    await this.redis.setConTtl(
      this.clave(originacion.id),
      JSON.stringify(originacion),
      this.ttl,
    );
  }

  private async leer(id: string): Promise<Originacion | null> {
    const json = await this.redis.get(this.clave(id));
    return json ? (JSON.parse(json) as Originacion) : null;
  }

  private clave(id: string): string {
    return `originacion:${id}`;
  }

  private claveReferencia(socioId: string, referencia: string): string {
    return `originacion:ref:${socioId}:${referencia}`;
  }

  /** Una linea JSON por ventana, igual que las metricas del sprint 2. */
  private volcar(): void {
    const v = this.ventana;
    if (Object.values(v).every((n) => n === 0)) return;
    this.logger.log(
      JSON.stringify({
        metrica: 'originaciones',
        replica: this.replica,
        modo: this.modo,
        ts: new Date().toISOString(),
        ...v,
      }),
    );
    this.ventana = contadoresVacios();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}
