import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { EventosModule } from '../eventos/eventos.module';
import { RedisModule } from '../redis/redis.module';
import { BloqueosConsumer } from './bloqueos.consumer';
import { BlocklistGuard } from './blocklist.guard';
import { PublicadorRechazosService } from './publicador-rechazos.service';
/*antifraude.module.ts 
/**
 * ASR de seguridad/deteccion (Martin, sprint 3). Modulo NUEVO: no toca
 * src/originaciones (ASR de escalabilidad) ni src/eventos (patron compartido).
 *
 * El BlocklistGuard se registra como APP_GUARD (global) para que corra ANTES
 * que los guards de los controllers (rate limiter y validador) sin reordenar
 * ningun @UseGuards, y para cubrir tambien /originaciones.
 */
@Module({
  imports: [RedisModule, EventosModule],
  providers: [
    PublicadorRechazosService,
    BloqueosConsumer,
    { provide: APP_GUARD, useClass: BlocklistGuard },
  ],
  exports: [PublicadorRechazosService],
})
export class AntifraudeModule {}
