import { Module } from '@nestjs/common';
import { PublicadorEventosService } from './publicador-eventos.service';

@Module({
  providers: [PublicadorEventosService],
  exports: [PublicadorEventosService],
})
export class EventosModule {}
