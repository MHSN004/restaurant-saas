import type { INestApplication } from '@nestjs/common';
import type { Express } from 'express';
import { corsOrigins, loadEnv } from './config/env';
import { AllExceptionsFilter } from './common/all-exceptions.filter';

/** Shared HTTP setup for production and e2e tests. */
export function setupApp(app: INestApplication): void {
  const env = loadEnv();
  const express = app.getHttpAdapter().getInstance() as Express;
  express.set('trust proxy', 1); // Railway / Vercel sit behind one proxy hop.
  express.disable('x-powered-by');
  app.enableCors({
    origin: corsOrigins(env),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    maxAge: 600,
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
}
