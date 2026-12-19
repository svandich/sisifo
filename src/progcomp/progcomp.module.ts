import { Module } from '@nestjs/common';
import { ProgCompService } from './progcomp.service';
import { VincularCommand } from './vincular.command';

@Module({
  providers: [ProgCompService, VincularCommand],
  exports: [ProgCompService, VincularCommand],
})
export class ProgCompModule {}
