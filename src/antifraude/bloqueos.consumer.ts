import { Message, SQSClient } from '@aws-sdk/client-sqs';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hostname } from 'node:os';
import { configAws } from '../eventos/aws-config';
import { ConsumidorSqs } from '../eventos/consumidor-sqs';
import { leerSobre } from '../eventos/sobre';
import { RedisService } from '../redis/redis.service';
import {
  ActorBloqueadoData,
  TIPO_ACTOR_BLOQUEADO,
} from './eventos-antifraude';

/**
 * ASR de seguridad/deteccion (Martin) · aplicacion del bloqueo.
 *
 * Consume antifraude.ActorBloqueado de la cola
 * distribucion--antifraude-ActorBloqueado y escribe blocklist:<socioId> en el
 * Redis COMPARTIDO con TTL.
 *
 * Que la clave viva en Redis y no en memoria del proceso es lo que hace que el
 * bloqueo valga en el 100 % de las replicas: la que consume el evento escribe,
 * y TODAS leen en su BlocklistGuard. No hay propagacion entre instancias ni
 * ventana de inconsistencia entre replicas.
 *
 * Idempotente por construccion: escribir la misma clave dos veces deja el
 * mismo estado (y renueva el TTL, que es lo deseable si el socio sigue
 * sondeando).
 *
 * El TTL viene en el evento (lo decide Antifraude, que es quien conoce la
 * politica); BLOQUEO_TTL_SEGUNDOS es solo el respaldo si no viniera.
 */
@Injectable()
export class BloqueosConsumer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(BloqueosConsumer.name);
  private readonly replica = hostname();
  private readonly ttlPorDefecto: number;
  private consumidor?: ConsumidorSqs;

  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {
    this.ttlPorDefecto = Number(
      config.get<string>('BLOQUEO_TTL_SEGUNDOS', '60'),
    );
  }

  onApplicationBootstrap(): void {
    const colaUrl = this.config.get<string>('SQS_COLA_BLOQUEOS_URL');
    if (!colaUrl) {
      this.logger.warn(
        'SQS_COLA_BLOQUEOS_URL vacia: no se aplican bloqueos de Antifraude',
      );
      return;
    }
    this.consumidor = new ConsumidorSqs({
      nombre: 'bloqueos',
      colaUrl,
      cliente: new SQSClient(configAws(this.config)),
      concurrencia: Number(
        this.config.get<string>('SQS_BLOQUEOS_CONCURRENCIA', '2'),
      ),
      maxMensajes: 10,
      procesar: (mensaje) => this.procesar(mensaje),
      logger: this.logger,
    });
    this.consumidor.iniciar();
  }

  private async procesar(mensaje: Message): Promise<void> {
    const sobre = leerSobre<ActorBloqueadoData>(mensaje.Body);
    if (sobre.type !== TIPO_ACTOR_BLOQUEADO) {
      this.logger.warn(`Tipo inesperado ${sobre.type}; se descarta`);
      return;
    }
    const d = sobre.data;
    const ttl = d.ttlSegundos > 0 ? d.ttlSegundos : this.ttlPorDefecto;

    await this.redis.setConTtl(
      `blocklist:${d.socioId}`,
      JSON.stringify({
        incidenteId: d.incidenteId,
        motivo: d.motivo,
        detectadoEn: d.detectadoEn,
        correlationId: sobre.correlationId,
      }),
      ttl,
    );

    // LA MEDIDA DEL ASR.
    //
    // latenciaMs = escritura de la blocklist - occurredAt del rechazo n.º 10.
    // El t0 (decimoRechazoEn) lo estampo una replica de Distribucion y este t1
    // lo estampa otra replica de Distribucion: las dos son AL2023 con Amazon
    // Time Sync, y la mitad de las veces es la misma maquina. latencias.sh
    // agrega estas lineas de las dos replicas y saca p50/p95/p99.
    const escritoEn = new Date();
    this.logger.log(
      JSON.stringify({
        metrica: 'bloqueo',
        replica: this.replica,
        socioId: d.socioId,
        incidenteId: d.incidenteId,
        correlationId: sobre.correlationId,
        conteoRechazos: d.conteoRechazos,
        ttlSegundos: ttl,
        decimoRechazoEn: d.decimoRechazoEn,
        detectadoEn: d.detectadoEn,
        escritoEn: escritoEn.toISOString(),
        latenciaMs: escritoEn.getTime() - Date.parse(d.decimoRechazoEn),
      }),
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumidor?.detener();
  }
}
