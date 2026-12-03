import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * Cuerpo de POST /originaciones: un banco aliado reporta que origino un
 * credito de vivienda y pide la oferta de vida hipotecario para el deudor.
 */
export class OriginarDto {
  /**
   * Id del credito en el sistema del banco. Clave de idempotencia por socio:
   * si el banco reintenta con la misma referencia, recibe la misma
   * originacion y no se genera una segunda oferta.
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  referenciaCredito!: string;

  @IsString()
  @IsNotEmpty()
  documento!: string;

  /** Saldo del credito a asegurar, en COP. */
  @IsNumber()
  @IsPositive()
  montoCredito!: number;

  @IsInt()
  @Min(12)
  @Max(360)
  plazoMeses!: number;

  /** Consentimiento del deudor para perfilar con Open Data. */
  @IsBoolean()
  aceptaOpenData!: boolean;
}
