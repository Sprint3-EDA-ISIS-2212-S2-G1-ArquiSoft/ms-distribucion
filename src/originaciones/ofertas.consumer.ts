import { Message, SQSClient } from '@aws-sdk/client-sqs';
import {
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { configAws } from '../eventos/aws-config';
import { ConsumidorSqs } from '../eventos/consumidor-sqs';
import { leerSobre } from '../eventos/sobre';
import { OfertaGeneradaData, TIPO_OFERTA_GENERADA } from './originacion';
import { OriginacionesService } from './originaciones.service';

/**
 * Consume cotizacion.OfertaVidaHipotecarioGenerada de la cola
 * distribucion--cotizacion-OfertaVidaHipotecarioGenerada y deja la oferta en
 * la originacion (PENDIENTE -> OFERTA_LISTA).
 *
 * Idempotente: aplicar la misma oferta dos veces deja el mismo estado.
 * Si SQS_COLA_OFERTAS_URL no esta definida, no arranca (p. ej. modo sync).
 */
@Injectable()
export class OfertasConsumer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OfertasConsumer.name);
  private consumidor?: ConsumidorSqs;

  constructor(
    private readonly config: ConfigService,
    private readonly originaciones: OriginacionesService,
  ) {}

  onApplicationBootstrap(): void {
    const colaUrl = this.config.get<string>('SQS_COLA_OFERTAS_URL');
    if (!colaUrl) {
      this.logger.warn('SQS_COLA_OFERTAS_URL vacia: no se consumen ofertas');
      return;
    }
    this.consumidor = new ConsumidorSqs({
      nombre: 'ofertas',
      colaUrl,
      cliente: new SQSClient(configAws(this.config)),
      concurrencia: Number(
        this.config.get<string>('SQS_OFERTAS_CONCURRENCIA', '2'),
      ),
      maxMensajes: 10,
      procesar: (mensaje) => this.procesar(mensaje),
      logger: this.logger,
    });
    this.consumidor.iniciar();
  }

  private async procesar(mensaje: Message): Promise<void> {
    const sobre = leerSobre<OfertaGeneradaData>(mensaje.Body);
    if (sobre.type !== TIPO_OFERTA_GENERADA) {
      this.logger.warn(`Tipo inesperado ${sobre.type}; se descarta`);
      return;
    }
    try {
      await this.originaciones.registrarOferta(sobre.data);
    } catch (error) {
      if (error instanceof NotFoundException) {
        // La originacion expiro: reintentar no la va a traer de vuelta.
        this.logger.warn(
          `${error.message}; oferta ${sobre.data.ofertaId} descartada`,
        );
        return;
      }
      throw error;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumidor?.detener();
  }
}
