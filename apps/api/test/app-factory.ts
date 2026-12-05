/**
 * Boot the full Nest `AppModule` against a Postgres test container so
 * integration tests can exercise the real DI graph, real guards, and real
 * controllers via supertest.
 *
 * The factory sets `DATABASE_URL` and `JWT_ACCESS_SECRET` *before* importing
 * `AppModule` because both are read at module-instantiation time (the DB pool
 * and `JwtStrategy` throw without them). For the same reason, never call
 * `bootIntegrationApp()` from the top of a test file — call it from
 * `beforeAll`, AFTER the container has started.
 *
 * Tests that need to bypass S3 (no MinIO in CI) or BullMQ workers (no Redis
 * in CI) can opt in via `{ s3Stub: true, stubQueues: true }`. Defaults are
 * off so existing tests preserve their original behavior.
 */

import 'reflect-metadata';
import { BadRequestException, ValidationPipe, type INestApplication } from '@nestjs/common';
import type { ValidationError } from '@nestjs/common';
import type { ContainerHandle } from './postgres-container';

export interface IntegrationApp {
  app: INestApplication;
  databaseUrl: string;
  jwtSecret: string;
}

export interface BootOptions {
  /** Swap S3ClientService for a no-op stub. CI doesn't run MinIO. */
  s3Stub?: boolean;
  /**
   * Swap BullMQ queue providers (offer delivery, payslip password) for
   * in-memory stubs AND no-op the corresponding processors so the
   * Worker constructor doesn't open a Redis connection on boot.
   */
  stubQueues?: boolean;
}

const TEST_JWT_SECRET = 'integration-test-jwt-secret-do-not-reuse';

export async function bootIntegrationApp(
  handle: ContainerHandle,
  options: BootOptions = {},
): Promise<IntegrationApp> {
  process.env.DATABASE_URL = handle.url;
  process.env.JWT_ACCESS_SECRET = TEST_JWT_SECRET;
  process.env.NODE_ENV = 'test';

  // Lazy-import after env is set — AppModule's providers read these at
  // instantiation. Top-level imports would lock in stale values.
  const { Test } = await import('@nestjs/testing');
  const { AppModule } = await import('@/app.module');
  const { S3ClientService } = await import('@/common/s3-client.service');

  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.s3Stub) {
    builder.overrideProvider(S3ClientService).useValue(buildS3Stub());
  }
  if (options.stubQueues) {
    const { OFFER_DELIVERY_QUEUE } = await import('@/recruitment/offer-delivery.tokens');
    const { OfferDeliveryProcessor } = await import('@/recruitment/offer-delivery.processor');
    builder.overrideProvider(OFFER_DELIVERY_QUEUE).useValue(buildQueueStub());
    builder.overrideProvider(OfferDeliveryProcessor).useValue(buildProcessorStub());
  }
  const moduleRef = await builder.compile();

  // Keep error-level logs on so CI surfaces unhandled controller errors
  // (Nest's default exception filter only emits "Internal server error"
  // in the response body — the stack is in the logger).
  const app = moduleRef.createNestApplication({ logger: ['error'] });

  // Mirror main.ts ValidationPipe so integration tests enforce the same
  // production validation rules and response shape.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors: ValidationError[]) => {
        const firstError = errors[0];
        const firstMessage = firstError?.constraints
          ? Object.values(firstError.constraints)[0]
          : 'Validation failed';
        const field = firstError?.property;
        return new BadRequestException({
          message: [firstMessage ?? 'Validation failed'],
          _field: field,
          error: 'Bad Request',
          statusCode: 400,
        });
      },
    }),
  );
  await app.init();

  return { app, databaseUrl: handle.url, jwtSecret: TEST_JWT_SECRET };
}

export async function shutdownIntegrationApp(integration: IntegrationApp): Promise<void> {
  await integration.app.close();
}

interface S3StubClient {
  send: (cmd: unknown) => Promise<{ Body?: unknown }>;
}

function buildS3Stub(): { client: S3StubClient } {
  return { client: { send: async () => ({ Body: undefined }) } };
}

interface QueueStub {
  add: (...args: unknown[]) => Promise<{ id: string }>;
  close: () => Promise<void>;
}

function buildQueueStub(): QueueStub {
  return {
    add: async () => ({ id: 'stub-job' }),
    close: async () => undefined,
  };
}

function buildProcessorStub(): Record<string, unknown> {
  return { process: async () => undefined, onModuleInit: async () => undefined };
}
