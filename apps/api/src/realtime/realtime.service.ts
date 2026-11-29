import { Injectable, Logger } from '@nestjs/common';
import type { RealtimeEvent, RealtimePayload } from '@rs/shared';
import { RealtimeGateway, rooms } from './realtime.gateway';

/** Fire-and-forget push notifications. A failed push never fails the request. */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);

  constructor(private readonly gateway: RealtimeGateway) {}

  toStaff(restaurantId: string, event: RealtimeEvent, payload: RealtimePayload): void {
    this.emit([rooms.staff(restaurantId)], event, payload);
  }

  toSession(sessionId: string, event: RealtimeEvent, payload: RealtimePayload): void {
    this.emit([rooms.session(sessionId)], event, payload);
  }

  /** Staff of the restaurant and the customers at that table. */
  toStaffAndSession(restaurantId: string, sessionId: string, event: RealtimeEvent, payload: RealtimePayload): void {
    this.emit([rooms.staff(restaurantId), rooms.session(sessionId)], event, payload);
  }

  private emit(targets: string[], event: RealtimeEvent, payload: RealtimePayload): void {
    try {
      this.gateway.server?.to(targets).emit(event, { ...payload, at: Date.now() });
    } catch (err) {
      this.logger.warn(`emit ${event} failed: ${(err as Error).message}`);
    }
  }
}
