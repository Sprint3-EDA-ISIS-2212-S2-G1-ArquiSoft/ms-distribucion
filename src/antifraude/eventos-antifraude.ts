/**
 * Contratos del journey de deteccion de sondeo de alcance.
 * Catalogo: infra-eda/contracts/events/catalogo-eventos.md
 *
 * Este archivo es IDENTICO en ms-antifraude y ms-distribucion (misma politica
 * que src/eventos: se copia, no se publica como paquete).
 *
 * NINGUNO de los dos eventos lleva PII: solo ids de socio, de recurso y de
 * correlacion. Ni nombres, ni documentos, ni cuerpos de peticion.
 */

export const TIPO_ACCESO_RECHAZADO = 'distribucion.AccesoRechazado';
export const TIPO_ACTOR_BLOQUEADO = 'antifraude.ActorBloqueado';

/** Por que Distribucion (o el servicio dueno del dato) rechazo el acceso. */
export type MotivoRechazo =
  /** El socio no tiene el scope que la ruta exige (ValidadorSocioGuard). */
  | 'FUERA_DE_ALCANCE'
  /** El recurso es de otro socio; lo decide su dueno (ms-cotizacion) y se propaga. */
  | 'RECURSO_AJENO'
  /** El X-Socio-Id no esta registrado en Redis. */
  | 'SOCIO_DESCONOCIDO';

/** data de distribucion.AccesoRechazado v1 (notification). */
export interface AccesoRechazadoData {
  /** Socio al que se le atribuye el intento (el actor del sondeo). */
  socioId: string;
  /** Ruta declarada, p. ej. 'GET /cotizaciones/:id'. */
  endpoint: string;
  /** Id del recurso concreto que se intento, si la ruta lo tiene. */
  recursoId: string | null;
  motivo: MotivoRechazo;
}

/** data de antifraude.ActorBloqueado v1 (notification). */
export interface ActorBloqueadoData {
  socioId: string;
  incidenteId: string;
  motivo: 'SONDEO_DE_ALCANCE';
  conteoRechazos: number;
  ventanaSegundos: number;
  /** TTL que Distribucion debe darle a la blocklist. */
  ttlSegundos: number;
  /** correlationId de TODOS los rechazos de la ventana: trazabilidad del incidente. */
  correlationIds: string[];
  /**
   * occurredAt del rechazo que completo el umbral (el n.º 10).
   *
   * Es el t0 de la medida del ASR: el bloqueo se mide desde aqui hasta que
   * Distribucion escribe la blocklist. Viaja en el evento para que la replica
   * que recibe el bloqueo pueda calcular la latencia sin consultar nada.
   */
  decimoRechazoEn: string;
  detectadoEn: string;
}
