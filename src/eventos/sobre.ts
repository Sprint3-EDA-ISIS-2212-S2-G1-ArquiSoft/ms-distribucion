import { randomUUID } from 'node:crypto';

/**
 * Sobre comun de los eventos de Solventa (infra-eda/contracts/events).
 *
 * Esta carpeta src/eventos es IDENTICA en ms-distribucion y ms-cotizacion: se
 * copia en vez de publicarse como paquete para no meterle al equipo un
 * registry de npm solo por cuatro archivos. Si se cambia en uno, se copia al
 * otro.
 */
export interface Sobre<T> {
  eventId: string;
  /** dominio.Evento, p. ej. distribucion.CreditoOriginado */
  type: string;
  version: number;
  occurredAt: string;
  producer: string;
  correlationId: string;
  /** Quien provoco el evento (aqui, el socio). */
  actor: string;
  data: T;
}

export function crearSobre<T>(opciones: {
  type: string;
  producer: string;
  actor: string;
  data: T;
  version?: number;
  eventId?: string;
  correlationId?: string;
  occurredAt?: Date;
}): Sobre<T> {
  return {
    eventId: opciones.eventId ?? randomUUID(),
    type: opciones.type,
    version: opciones.version ?? 1,
    occurredAt: (opciones.occurredAt ?? new Date()).toISOString(),
    producer: opciones.producer,
    correlationId: opciones.correlationId ?? randomUUID(),
    actor: opciones.actor,
    data: opciones.data,
  };
}

/** Lanza si el cuerpo no es un sobre valido; el mensaje termina en la DLQ. */
export function leerSobre<T>(cuerpo: string | undefined): Sobre<T> {
  if (!cuerpo) throw new Error('Mensaje SQS sin cuerpo');
  const sobre = JSON.parse(cuerpo) as Sobre<T>;
  if (!sobre.eventId || !sobre.type || sobre.data === undefined) {
    throw new Error('El mensaje no tiene el sobre comun (eventId/type/data)');
  }
  return sobre;
}
