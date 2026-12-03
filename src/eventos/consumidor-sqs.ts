import {
  DeleteMessageCommand,
  Message,
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { Logger } from '@nestjs/common';

export interface OpcionesConsumidor {
  nombre: string;
  colaUrl: string;
  cliente: SQSClient;
  /** Ciclos de long polling en paralelo (consumidores competidores dentro del proceso). */
  concurrencia: number;
  /** Mensajes por ReceiveMessage (1..10). */
  maxMensajes: number;
  procesar: (mensaje: Message) => Promise<void>;
  logger: Logger;
}

/**
 * Consumidor generico de una cola SQS.
 *
 * Contrapresion: como mucho concurrencia x maxMensajes mensajes en vuelo por
 * proceso. El resto se queda en la cola hasta que haya capacidad; nunca se
 * reciben mas mensajes de los que se pueden procesar.
 *
 * Entrega at-least-once:
 *  - el mensaje se borra SOLO si procesar() termino bien;
 *  - si lanza (o el proceso muere), no se borra: vuelve a ser visible al
 *    vencer el VisibilityTimeout de la cola y lo toma otro consumidor;
 *  - a la 5.a recepcion fallida SQS lo mueve a la DLQ (RedrivePolicy).
 * Por eso procesar() tiene que ser idempotente.
 */
export class ConsumidorSqs {
  private activo = false;
  private ciclos: Promise<void>[] = [];

  constructor(private readonly opciones: OpcionesConsumidor) {}

  iniciar(): void {
    const { nombre, colaUrl, concurrencia, maxMensajes, logger } =
      this.opciones;
    this.activo = true;
    for (let i = 0; i < concurrencia; i++) {
      this.ciclos.push(this.ciclo());
    }
    logger.log(
      `Consumidor ${nombre} escuchando ${colaUrl} (concurrencia ${concurrencia} x ${maxMensajes} mensajes)`,
    );
  }

  async detener(): Promise<void> {
    this.activo = false;
    await Promise.allSettled(this.ciclos);
  }

  private async ciclo(): Promise<void> {
    const { colaUrl, cliente, maxMensajes, logger, nombre } = this.opciones;
    while (this.activo) {
      let mensajes: Message[] = [];
      try {
        const respuesta = await cliente.send(
          new ReceiveMessageCommand({
            QueueUrl: colaUrl,
            MaxNumberOfMessages: maxMensajes,
            // Long polling: espera hasta 20 s si la cola esta vacia, sin
            // gastar llamadas en vacio.
            WaitTimeSeconds: this.activo ? 20 : 0,
            MessageSystemAttributeNames: ['ApproximateReceiveCount'],
          }),
        );
        mensajes = respuesta.Messages ?? [];
      } catch (error) {
        logger.error(`${nombre}: ReceiveMessage fallo: ${String(error)}`);
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }

      await Promise.all(
        mensajes.map(async (mensaje) => {
          try {
            await this.opciones.procesar(mensaje);
            await cliente.send(
              new DeleteMessageCommand({
                QueueUrl: colaUrl,
                ReceiptHandle: mensaje.ReceiptHandle,
              }),
            );
          } catch (error) {
            const intentos = mensaje.Attributes?.ApproximateReceiveCount ?? '?';
            logger.warn(
              `${nombre}: mensaje ${mensaje.MessageId} fallo (intento ${intentos}), se reintentara: ${String(error)}`,
            );
          }
        }),
      );
    }
  }
}
