import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AuthResponse, PublicUser } from '@rs/shared';
import type { Restaurant, User } from '@prisma/client';
import { loadEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import type { JwtPayload, RequestMeta } from '../common/auth-user';
import { burnPasswordCheck, verifyPassword } from './password';

type UserWithRestaurant = User & { restaurant: Pick<Restaurant, 'id' | 'name' | 'slug' | 'status'> | null };

const INVALID_CREDENTIALS = { code: 'INVALID_CREDENTIALS', message: 'Incorrect email or password.' };
const SESSION_EXPIRED = { code: 'SESSION_EXPIRED', message: 'Your session has expired. Please sign in again.' };

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function toPublicUser(user: UserWithRestaurant): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    restaurantId: user.restaurantId,
    restaurant: user.restaurant
      ? { id: user.restaurant.id, name: user.restaurant.name, slug: user.restaurant.slug }
      : null,
  };
}

const restaurantSelect = { select: { id: true, name: true, slug: true, status: true } } as const;

@Injectable()
export class AuthService {
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(email: string, password: string, meta: RequestMeta): Promise<AuthResponse> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: { restaurant: restaurantSelect },
    });
    if (!user) {
      await burnPasswordCheck(password);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok) {
      await this.audit.log({
        restaurantId: user.restaurantId,
        actorId: user.id,
        action: 'auth.login_failed',
        entity: 'user',
        entityId: user.id,
        meta: { ip: meta.ip },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    this.assertCanSignIn(user);

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const tokens = await this.issueTokens(user, randomUUID(), meta);
    return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, user: toPublicUser(user) };
  }

  async refresh(rawToken: string, meta: RequestMeta): Promise<AuthResponse> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { user: { include: { restaurant: restaurantSelect } } },
    });
    if (!existing) throw new UnauthorizedException(SESSION_EXPIRED);

    if (existing.revokedAt) {
      // A rotated-out token was presented again: likely stolen. Kill the whole session family.
      await this.revokeFamily(existing.familyId);
      await this.audit.log({
        restaurantId: existing.user.restaurantId,
        actorId: existing.userId,
        action: 'auth.refresh_reuse_detected',
        entity: 'refresh_token',
        entityId: existing.id,
        meta: { ip: meta.ip },
      });
      throw new UnauthorizedException(SESSION_EXPIRED);
    }
    if (existing.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException(SESSION_EXPIRED);
    this.assertCanSignIn(existing.user);

    // Atomic rotation: only one concurrent caller can consume this token.
    const consumed = await this.prisma.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (consumed.count === 0) {
      await this.revokeFamily(existing.familyId);
      throw new UnauthorizedException(SESSION_EXPIRED);
    }

    const tokens = await this.issueTokens(existing.user, existing.familyId, meta);
    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { replacedById: tokens.refreshTokenId },
    });
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: toPublicUser(existing.user),
    };
  }

  async logout(rawToken: string): Promise<void> {
    const existing = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(rawToken) } });
    if (existing) await this.revokeFamily(existing.familyId);
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { restaurant: restaurantSelect },
    });
    if (!user) throw new UnauthorizedException(SESSION_EXPIRED);
    return toPublicUser(user);
  }

  /** Revoke every session for these users (used on suspension / deactivation). */
  async revokeAllForUsers(userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    await this.prisma.refreshToken.updateMany({
      where: { userId: { in: userIds }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private assertCanSignIn(user: UserWithRestaurant): void {
    if (!user.isActive) {
      throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'This account is no longer active.' });
    }
    if (user.role !== 'SUPER_ADMIN') {
      if (!user.restaurant) {
        throw new ForbiddenException({ code: 'NO_TENANT', message: 'No restaurant is linked to this account.' });
      }
      if (user.restaurant.status !== 'ACTIVE') {
        throw new ForbiddenException({
          code: 'RESTAURANT_SUSPENDED',
          message: 'This restaurant account is suspended. Please contact support.',
        });
      }
    }
  }

  private async issueTokens(user: User, familyId: string, meta: RequestMeta) {
    const payload: JwtPayload = { sub: user.id, role: user.role, rid: user.restaurantId };
    const accessToken = await this.jwt.signAsync(payload);
    const refreshToken = randomBytes(48).toString('base64url');
    const record = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
    });
    return { accessToken, refreshToken, refreshTokenId: record.id };
  }
}
