import { Injectable, Logger } from '@nestjs/common';
import webpush from 'web-push';
import { loadEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

/** Browser Web Push for loyalty follow-ups. Disabled (no-op) when VAPID keys aren't configured. */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly env = loadEnv();
  readonly enabled = !!(this.env.VAPID_PUBLIC_KEY && this.env.VAPID_PRIVATE_KEY);

  constructor(private readonly prisma: PrismaService) {
    if (this.enabled) {
      webpush.setVapidDetails(this.env.VAPID_SUBJECT, this.env.VAPID_PUBLIC_KEY!, this.env.VAPID_PRIVATE_KEY!);
    }
  }

  get publicKey(): string | null {
    return this.enabled ? this.env.VAPID_PUBLIC_KEY! : null;
  }

  /** Sends to every subscriber of a restaurant; prunes subscriptions the browser has revoked. */
  async broadcast(restaurantId: string, payload: { title: string; body: string; url: string }): Promise<{ sent: number; removed: number; failed: number }> {
    if (!this.enabled) return { sent: 0, removed: 0, failed: 0 };
    const subs = await this.prisma.tenant(restaurantId).pushSubscription.findMany({ where: { restaurantId } });
    let sent = 0;
    let failed = 0;
    const dead: string[] = [];
    const data = JSON.stringify(payload);
    // Small batches so one slow push service doesn't hold everything up.
    for (let i = 0; i < subs.length; i += 20) {
      await Promise.all(
        subs.slice(i, i + 20).map(async (s) => {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, data, { TTL: 86_400 });
            sent++;
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) dead.push(s.id);
            else {
              failed++;
              this.logger.warn(`push failed (${status ?? 'network'})`);
            }
          }
        }),
      );
    }
    if (dead.length) await this.prisma.tenant(restaurantId).pushSubscription.deleteMany({ where: { id: { in: dead } } });
    return { sent, removed: dead.length, failed };
  }
}
