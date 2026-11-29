import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { Roles as R, type Role } from '@rs/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser, JwtPayload } from './auth-user';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';

type AuthedRequest = Request & { user?: AuthUser };

function isPublic(reflector: Reflector, ctx: ExecutionContext): boolean {
  return !!reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
}

/** 1) Verifies the Bearer access token and attaches req.user. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (isPublic(this.reflector, ctx)) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException({ code: 'NO_TOKEN', message: 'Please sign in to continue.' });
    }
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(header.slice(7));
      req.user = { id: payload.sub, role: payload.role, restaurantId: payload.rid ?? null };
      return true;
    } catch {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Your session has expired.' });
    }
  }
}

/** 2) Enforces @Roles(...) metadata. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    if (isPublic(this.reflector, ctx)) return true;
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required || required.length === 0) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user || !required.includes(user.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have access to this.' });
    }
    return true;
  }
}

/**
 * 3) Live account checks on every request: the user must still be active and,
 * for restaurant staff, belong to a restaurant that is not suspended. This makes
 * suspension and deactivation take effect immediately, not when the token expires.
 */
@Injectable()
export class AccountStatusGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (isPublic(this.reflector, ctx)) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user) throw new UnauthorizedException({ code: 'NO_TOKEN', message: 'Please sign in to continue.' });

    const record = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { isActive: true, role: true, restaurantId: true, restaurant: { select: { status: true } } },
    });
    if (!record || !record.isActive) {
      throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'This account is no longer active.' });
    }
    if (record.role !== user.role || record.restaurantId !== user.restaurantId) {
      throw new UnauthorizedException({ code: 'TOKEN_STALE', message: 'Your access changed. Please sign in again.' });
    }
    if (user.role !== R.SUPER_ADMIN) {
      if (!record.restaurant) {
        throw new ForbiddenException({ code: 'NO_TENANT', message: 'No restaurant is linked to this account.' });
      }
      if (record.restaurant.status !== 'ACTIVE') {
        throw new ForbiddenException({
          code: 'RESTAURANT_SUSPENDED',
          message: 'This restaurant account is suspended. Please contact support.',
        });
      }
    }
    return true;
  }
}
