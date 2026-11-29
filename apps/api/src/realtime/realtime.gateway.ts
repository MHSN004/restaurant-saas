import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { corsOrigins, loadEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from '../common/auth-user';
import { TableTokenService } from './table-token.service';

export const rooms = {
  staff: (rid: string) => `r:${rid}:staff`,
  kitchen: (rid: string) => `r:${rid}:kitchen`,
  waiter: (rid: string) => `r:${rid}:waiter`,
  session: (sid: string) => `s:${sid}`,
};

/**
 * Socket.IO gateway. Clients authenticate in the handshake with `auth: { token }`:
 *  - staff access token  -> joins their restaurant's staff room (+ kitchen / waiter rooms by role)
 *  - table session token -> joins only that table session's room
 * The server only pushes "something changed" signals; clients re-fetch over REST, so the
 * REST API (with all its permission checks) stays the single source of truth.
 */
@WebSocketGateway({
  cors: { origin: corsOrigins(loadEnv()), credentials: true },
  transports: ['websocket', 'polling'],
})
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer() server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly tableTokens: TableTokenService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token = typeof client.handshake.auth?.token === 'string' ? client.handshake.auth.token : null;
    if (!token) return this.reject(client, 'missing token');

    // Staff?
    try {
      const p = await this.jwt.verifyAsync<JwtPayload>(token);
      if (!p.rid) return this.reject(client, 'no tenant');
      const user = await this.prisma.user.findUnique({
        where: { id: p.sub },
        select: { isActive: true, restaurantId: true, restaurant: { select: { status: true } } },
      });
      if (!user?.isActive || user.restaurantId !== p.rid || user.restaurant?.status !== 'ACTIVE') {
        return this.reject(client, 'inactive');
      }
      const joins = [rooms.staff(p.rid)];
      if (p.role === 'KITCHEN' || p.role === 'OWNER' || p.role === 'MANAGER') joins.push(rooms.kitchen(p.rid));
      if (p.role === 'WAITER' || p.role === 'OWNER' || p.role === 'MANAGER') joins.push(rooms.waiter(p.rid));
      await client.join(joins);
      client.emit('ready', { scope: 'staff' });
      return;
    } catch {
      /* not a staff token; try table token */
    }

    try {
      const t = await this.tableTokens.verify(token);
      await client.join(rooms.session(t.sid));
      client.emit('ready', { scope: 'table' });
    } catch {
      this.reject(client, 'invalid token');
    }
  }

  private reject(client: Socket, reason: string): void {
    this.logger.debug(`socket rejected: ${reason}`);
    client.emit('auth_error', { message: 'Not authorised' });
    client.disconnect(true);
  }
}
