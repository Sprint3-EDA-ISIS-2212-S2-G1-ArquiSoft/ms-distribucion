import { Module } from '@nestjs/common';
import { CotizacionClient } from '../clients/cotizacion.client';
import { EventosModule } from '../eventos/eventos.module';
import { RedisModule } from '../redis/redis.module';
import { SociosModule } from '../socios/socios.module';
import { ValidadorSocioGuard } from '../validador-socio/validador-socio.guard';
import { OfertasConsumer } from './ofertas.consumer';
import { OriginacionesController } from './originaciones.controller';
import { OriginacionesService } from './originaciones.service';

/** Journey de originacion hipotecaria (ASR de escalabilidad, sprint 3). */
@Module({
  imports: [RedisModule, SociosModule, EventosModule],
  controllers: [OriginacionesController],
  providers: [
    OriginacionesService,
    OfertasConsumer,
    CotizacionClient,
    ValidadorSocioGuard,
  ],
})
export class OriginacionesModule {}
