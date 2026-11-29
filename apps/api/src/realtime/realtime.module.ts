import { Global, Module } from '@nestjs/common';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';
import { TableTokenService } from './table-token.service';

@Global()
@Module({
  providers: [RealtimeGateway, RealtimeService, TableTokenService],
  exports: [RealtimeService, TableTokenService],
})
export class RealtimeModule {}
