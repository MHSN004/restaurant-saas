import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { loadEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword } from './password';

/**
 * Creates the platform Super Admin on first boot from SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD.
 * Never overwrites an existing account.
 */
@Injectable()
export class SuperAdminBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger(SuperAdminBootstrap.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    const env = loadEnv();
    if (!env.SUPER_ADMIN_EMAIL || !env.SUPER_ADMIN_PASSWORD) return;
    const email = env.SUPER_ADMIN_EMAIL.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) return;
    await this.prisma.user.create({
      data: {
        email,
        name: env.SUPER_ADMIN_NAME,
        passwordHash: await hashPassword(env.SUPER_ADMIN_PASSWORD),
        role: 'SUPER_ADMIN',
      },
    });
    this.logger.log(`Super Admin created: ${email}`);
  }
}
