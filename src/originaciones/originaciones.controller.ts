import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Scope } from '../validador-socio/scope.decorator';
import { ValidadorSocioGuard } from '../validador-socio/validador-socio.guard';
import { OriginarDto } from './dtos/originar.dto';
import { Originacion } from './originacion';
import { OriginacionesService } from './originaciones.service';

/**
 * API de originaciones para bancos aliados (journey 5 del enunciado).
 *
 * Seguridad: mismo ValidadorSocioGuard (socio por X-Socio-Id + scope) que el
 * resto de la API de socios.
 *
 * Sin RateLimiterGuard a proposito: en este flujo la demanda la controla la
 * cola (el 202 solo encola) y la contrapresion del worker; el token bucket
 * sigue protegiendo la cotizacion en linea. Si el equipo quiere cuota tambien
 * aqui, basta con agregar RateLimiterGuard al @UseGuards.
 */
@Controller('originaciones')
@UseGuards(ValidadorSocioGuard)
export class OriginacionesController {
  constructor(private readonly originaciones: OriginacionesService) {}

  /**
   * eda:  202 Accepted con estado PENDIENTE (la oferta llega por evento).
   * sync: 200 OK con la oferta ya calculada (linea base).
   */
  @Scope('originaciones')
  @Post()
  async originar(
    @Body() dto: OriginarDto,
    @Headers('x-socio-id') socioId: string,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Originacion> {
    const originacion = await this.originaciones.originar(
      dto,
      socioId,
      correlationId,
    );
    res.status(originacion.estado === 'PENDIENTE' ? 202 : 200);
    res.setHeader('Location', `/originaciones/${originacion.id}`);
    return originacion;
  }

  @Scope('originaciones:leer')
  @Get(':id')
  consultar(
    @Param('id') id: string,
    @Headers('x-socio-id') socioId: string,
  ): Promise<Originacion> {
    return this.originaciones.consultar(id, socioId);
  }
}
