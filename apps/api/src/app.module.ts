import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { LoggerModule, type Params } from 'nestjs-pino';
import type { Options as PinoHttpOptions } from 'pino-http';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { ThrottlerModule, ThrottlerGuard, seconds } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { StepUpContextInterceptor } from '@/auth/step-up-context.interceptor';
import { HealthController } from '@/health.controller';
import { DbModule } from '@/db/db.module';
import { CryptoModule } from '@/crypto/crypto.module';
import { AuditModule } from '@/payroll/audit.module';
import { AuthModule } from '@/auth/auth.module';
import { HrModule } from '@/hr/hr.module';
import { AdminModule } from '@/admin/admin.module';
import { WorkflowModule } from '@/workflow/workflow.module';
import { PayrollModule } from '@/payroll/payroll.module';
import { RecruitmentModule } from '@/recruitment/recruitment.module';
import { LlmModule } from '@/llm/llm.module';
import { OcrModule } from '@/ocr/ocr.module';
import { ReceiptsModule } from '@/receipts/receipts.module';
import { CvModule } from '@/cv/cv.module';
import { ReportsModule } from '@/reports/reports.module';
import { CronModule } from '@/cron/cron.module';
import { FeedbackModule } from '@/feedback/feedback.module';
import { UpgradeModule } from '@/upgrade/upgrade.module';
import { GoogleCalendarModule } from '@/google-calendar/google-calendar.module';
import { PermissionsModule } from '@/permissions/permissions.module';
import { LookupsModule } from '@/lookups/lookups.module';
import { FeatureGuideModule } from '@/feature-guide/feature-guide.module';
import { NotificationsModule } from '@/notifications/notifications.module';

const isProd = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';

// Paths kept in sync with sensitive surfaces: auth headers, password/token bodies,
// and any nested object whose key matches password / refreshToken / accessToken.
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body.password',
  'req.body.newPassword',
  'req.body.token',
  '*.password',
  '*.refreshToken',
  '*.accessToken',
];

// Don't spam logs with health/metrics probes from k8s / load balancers.
const SILENT_PATHS = new Set(['/health', '/healthz', '/metrics', '/api/health']);

const pinoHttpOptions: PinoHttpOptions = {
  level: isProd ? 'info' : 'debug',
  transport: isProd
    ? undefined
    : {
        target: 'pino-pretty',
        options: { singleLine: true, translateTime: 'SYS:HH:MM:ss.l' },
      },
  redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  // Reuse caller-provided request id when present so traces survive across
  // gateway → API boundaries; otherwise mint a uuid.
  genReqId: (req: IncomingMessage) => {
    const hdr = req.headers['x-request-id'];
    if (typeof hdr === 'string' && hdr.length > 0) return hdr;
    if (Array.isArray(hdr) && hdr.length > 0) return hdr[0]!;
    return randomUUID();
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  autoLogging: {
    ignore: (req: IncomingMessage) => {
      const url = req.url ?? '';
      const path = url.split('?')[0] ?? '';
      return SILENT_PATHS.has(path);
    },
  },
};

const loggerParams: Params = {
  pinoHttp: pinoHttpOptions,
};

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LoggerModule.forRoot(loggerParams),
    ScheduleModule.forRoot(),
    // Global rate limiting. Tracks by req.ip — Express `trust proxy: 1` is set
    // in main.ts so X-Forwarded-For is honored behind the LB. Three layered
    // buckets catch different attack shapes: burst (1s), sustained (10s),
    // and slow drip (60s). Per-route tighter overrides (e.g. /auth/login)
    // are declared via @Throttle() on the controller.
    // In test mode, limits are set very high so integration tests are not
    // throttled — the throttler integration test uses its own isolated app
    // instance with the real (tight) limits applied via @Throttle() on the route.
    ThrottlerModule.forRoot({
      throttlers: isTest
        ? [{ name: 'short', ttl: seconds(1), limit: 10_000 }]
        : [
            { name: 'short', ttl: seconds(1), limit: 5 },
            { name: 'medium', ttl: seconds(10), limit: 30 },
            { name: 'long', ttl: seconds(60), limit: 100 },
          ],
    }),
    DbModule,
    CryptoModule,
    AuditModule,
    AuthModule,
    HrModule,
    AdminModule,
    WorkflowModule,
    PayrollModule,
    RecruitmentModule,
    LlmModule,
    OcrModule,
    ReceiptsModule,
    CvModule,
    ReportsModule,
    CronModule,
    FeedbackModule,
    UpgradeModule,
    GoogleCalendarModule,
    PermissionsModule,
    LookupsModule,
    FeatureGuideModule,
    NotificationsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Register globally so every route is throttled by default.
    // Routes can override via @Throttle() (tighter) or @SkipThrottle() (off).
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Stamp req.stepUpAgeSec from a valid X-Step-Up header (HR-42). Read-only,
    // never blocks — feeds mfaAgeSec into the audit trail.
    { provide: APP_INTERCEPTOR, useClass: StepUpContextInterceptor },
  ],
})
export class AppModule {}
