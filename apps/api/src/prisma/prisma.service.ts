import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns a Prisma client where every query runs inside a transaction that
 * switches to the restricted `app_rls` role with `app.restaurant_id` set, so
 * Postgres Row-Level Security enforces tenant isolation as a second layer
 * beneath the application's own `restaurantId` filters.
 */
export function forTenant(client: PrismaClient, restaurantId: string) {
  if (!UUID_RE.test(restaurantId)) {
    throw new Error('Invalid tenant id');
  }
  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          const [, , result] = await client.$transaction([
            client.$executeRaw`SELECT set_config('app.restaurant_id', ${restaurantId}, true)`,
            client.$executeRawUnsafe('SET LOCAL ROLE app_rls'),
            query(args),
          ]);
          return result;
        },
      },
    },
  });
}

export type TenantClient = ReturnType<typeof forTenant>;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /** Tenant-scoped client protected by Row-Level Security. */
  tenant(restaurantId: string): TenantClient {
    return forTenant(this, restaurantId);
  }

  /**
   * Multi-step tenant work in ONE interactive transaction, under Row-Level Security.
   * Use for anything that must be atomic (placing orders, opening sessions, status changes).
   */
  async tenantTx<T>(restaurantId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (!UUID_RE.test(restaurantId)) throw new Error('Invalid tenant id');
    return this.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.restaurant_id', ${restaurantId}, true)`;
        await tx.$executeRawUnsafe('SET LOCAL ROLE app_rls');
        return fn(tx);
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  }
}
