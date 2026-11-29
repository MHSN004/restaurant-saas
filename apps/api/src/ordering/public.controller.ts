import {
  Body,
  CanActivate,
  Controller,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  REALTIME_EVENTS,
  placeOrderSchema,
  type CustomerSessionDto,
  type JoinSessionResponse,
  type PlaceOrderInput,
  type PublicTableMenu,
} from '@rs/shared';
import { Public } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { TableTokenService, type TableTokenPayload } from '../realtime/table-token.service';
import { menuItemInclude, toCategoryDto, toMenuItemDto } from './mappers';
import { OrdersService } from './orders.service';

const QR_RE = /^[A-Za-z0-9_-]{16,64}$/;

type TableRequest = Request & { table?: TableTokenPayload };

/** Validates the customer's table-session token and that the session/restaurant are still live. */
@Injectable()
export class TableSessionGuard implements CanActivate {
  constructor(
    private readonly tokens: TableTokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<TableRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException({ code: 'TABLE_SESSION_INVALID', message: 'Please scan the table QR code to order.' });
    }
    const payload = await this.tokens.verify(header.slice(7));
    const restaurant = await this.prisma.restaurant.findUnique({ where: { id: payload.rid }, select: { status: true } });
    if (!restaurant || restaurant.status !== 'ACTIVE') {
      throw new ForbiddenException({ code: 'RESTAURANT_UNAVAILABLE', message: 'This restaurant is not taking orders right now.' });
    }
    req.table = payload;
    return true;
  }
}

const TableCtx = createParamDecorator((_d: unknown, ctx: ExecutionContext): TableTokenPayload => {
  return ctx.switchToHttp().getRequest<TableRequest>().table!;
});

/**
 * Customer-facing endpoints. No staff login: access is by the table's QR token, then by a
 * short-lived signed table-session token.
 */
@Controller('public')
@Public()
export class PublicController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly tokens: TableTokenService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Look up a table by its QR token (system access: the restaurant isn't known yet). */
  private async resolveTable(qrToken: string) {
    if (!QR_RE.test(qrToken)) throw this.invalidQr();
    const table = await this.prisma.diningTable.findUnique({
      where: { qrToken },
      select: {
        id: true,
        label: true,
        isActive: true,
        restaurant: {
          select: { id: true, name: true, slug: true, logoUrl: true, primaryColor: true, accentColor: true, currency: true, status: true },
        },
      },
    });
    if (!table) throw this.invalidQr();
    if (table.restaurant.status !== 'ACTIVE') {
      throw new ForbiddenException({ code: 'RESTAURANT_UNAVAILABLE', message: 'This restaurant is not taking orders right now.' });
    }
    if (!table.isActive) {
      throw new NotFoundException({ code: 'TABLE_INACTIVE', message: 'This table isn’t taking orders right now. Please ask a member of staff.' });
    }
    return table;
  }

  private invalidQr() {
    return new NotFoundException({
      code: 'QR_INVALID',
      message: 'This QR code isn’t valid any more. Please ask staff for help or scan the code on your table again.',
    });
  }

  @Get('tables/:qrToken')
  async menu(@Param('qrToken') qrToken: string, @Res({ passthrough: true }) res: Response): Promise<PublicTableMenu> {
    const table = await this.resolveTable(qrToken);
    const rid = table.restaurant.id;
    const categories = await this.prisma.tenant(rid).menuCategory.findMany({
      where: { restaurantId: rid, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        items: {
          // Unavailable items stay visible (greyed out) so guests know they exist.
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          include: menuItemInclude,
        },
      },
    });
    const dtos = categories.map(toCategoryDto).filter((c) => c.items.length > 0);
    const featured = dtos.flatMap((c) => c.items).filter((i) => i.isFeatured && i.isAvailable);
    res.setHeader('Cache-Control', 'no-store');
    const { status: _status, ...restaurant } = table.restaurant;
    return { restaurant, table: { id: table.id, label: table.label }, categories: dtos, featured };
  }

  /** Join the table's open session (or open one) and receive a table-session token. */
  @Post('tables/:qrToken/join')
  @HttpCode(200)
  async join(@Param('qrToken') qrToken: string): Promise<JoinSessionResponse> {
    const table = await this.resolveTable(qrToken);
    const rid = table.restaurant.id;
    const session = await this.orders.openOrJoinSession(rid, table.id);
    const token = await this.tokens.sign({ sid: session.id, rid, tid: table.id });
    return { token, session: await this.orders.getSession(rid, session.id) };
  }

  @Get('session')
  @UseGuards(TableSessionGuard)
  async session(@TableCtx() t: TableTokenPayload): Promise<CustomerSessionDto> {
    return this.orders.getSession(t.rid, t.sid);
  }

  @Post('session/orders')
  @UseGuards(TableSessionGuard)
  async placeOrder(
    @TableCtx() t: TableTokenPayload,
    @Body(new ZodPipe(placeOrderSchema)) body: PlaceOrderInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { order, duplicate } = await this.orders.placeOrder(
      { restaurantId: t.rid, tableId: t.tid, sessionId: t.sid, source: 'CUSTOMER' },
      body,
    );
    res.status(duplicate ? 200 : 201);
    return order;
  }

  /** "Call waiter" button. */
  @Post('session/assist')
  @HttpCode(200)
  @UseGuards(TableSessionGuard)
  async assist(@TableCtx() t: TableTokenPayload): Promise<{ ok: true }> {
    const session = await this.prisma.tenant(t.rid).tableSession.findFirst({ where: { id: t.sid }, select: { status: true } });
    if (!session || session.status !== 'OPEN') {
      throw new UnauthorizedException({ code: 'TABLE_SESSION_INVALID', message: 'Your table session has ended. Please scan the QR code again.' });
    }
    await this.prisma.tenant(t.rid).diningTable.update({ where: { id: t.tid }, data: { status: 'NEEDS_ASSISTANCE' } });
    this.realtime.toStaff(t.rid, REALTIME_EVENTS.TABLE_UPDATED, { tableId: t.tid, sessionId: t.sid, status: 'NEEDS_ASSISTANCE' });
    return { ok: true };
  }

  /** Branding for any public page that only knows the slug. */
  @Get('restaurants/:slug')
  async restaurant(@Param('slug') slug: string) {
    const r = await this.prisma.restaurant.findUnique({
      where: { slug },
      select: { id: true, name: true, slug: true, logoUrl: true, primaryColor: true, accentColor: true, currency: true, status: true },
    });
    if (!r || r.status !== 'ACTIVE') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Restaurant not found.' });
    const { status: _s, ...rest } = r;
    return { ...rest, featured: (await this.featured(r.id)).map(toMenuItemDto) };
  }

  private featured(rid: string) {
    return this.prisma.tenant(rid).menuItem.findMany({
      where: { restaurantId: rid, isFeatured: true, isAvailable: true, category: { isActive: true } },
      include: menuItemInclude,
      take: 12,
    });
  }
}
