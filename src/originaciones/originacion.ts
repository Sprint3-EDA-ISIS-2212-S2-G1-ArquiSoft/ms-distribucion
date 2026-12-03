/** Datos de CreditoOriginado (contrato en infra-eda/contracts/events). */
export interface CreditoOriginadoData {
  originacionId: string;
  socioId: string;
  referenciaCredito: string;
  documento: string;
  montoCredito: number;
  plazoMeses: number;
  aceptaOpenData: boolean;
}

/** Datos de OfertaVidaHipotecarioGenerada. */
export interface OfertaGeneradaData {
  ofertaId: string;
  originacionId: string;
  socioId: string;
  primaMensual: string;
  sumaAsegurada: string;
  score: number;
  origenScore: 'OPEN_DATA' | 'CACHE' | 'DEFECTO';
  perfilDegradado: boolean;
  originadaEn: string;
  generadaEn: string;
}

export type EstadoOriginacion = 'PENDIENTE' | 'OFERTA_LISTA';

/** Lo que Distribucion guarda en Redis (originacion:<id>) y devuelve al socio. */
export interface Originacion {
  id: string;
  socioId: string;
  referenciaCredito: string;
  estado: EstadoOriginacion;
  /** eda: se publico CreditoOriginado; sync: se llamo directo a Cotizacion. */
  modo: 'eda' | 'sync';
  recibidaEn: string;
  oferta?: Omit<OfertaGeneradaData, 'originacionId' | 'socioId'>;
  ofertaRecibidaEn?: string;
}

export const TOPIC_CREDITO_ORIGINADO = 'distribucion.CreditoOriginado';
export const TIPO_OFERTA_GENERADA = 'cotizacion.OfertaVidaHipotecarioGenerada';
