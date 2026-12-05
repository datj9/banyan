import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { BadRequestException, Logger as NestLogger, ValidationPipe } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { AppModule } from '@/app.module';
import { GlobalExceptionFilter } from '@/common/errors/global-exception.filter';

// Tesseract.js' Worker re-throws errors via process.nextTick — bypasses any
// try/catch around recognize(). Without this guard a single failed OCR call
// kills the whole API process. Suppress only the known tesseract pattern;
// everything else still crashes-and-restarts so real bugs aren't hidden.
const tesseractGuardLogger = new NestLogger('TesseractGuard');
process.on('uncaughtException', (err: Error) => {
  const msg = err?.message ?? '';
  if (msg.includes('attempting to read image') || msg.includes('Pdf reading is not supported')) {
    tesseractGuardLogger.warn({ err: msg }, 'tesseract worker error suppressed');
    return;
  }

  tesseractGuardLogger.error(err.stack ?? err.message ?? String(err), 'uncaughtException');
  process.exit(1);
});

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  // Replace the default Nest console logger with nestjs-pino so buffered logs
  // (and everything after) flow through pino's structured pipeline.
  app.useLogger(app.get(Logger));

  const expressApp = app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void };
  expressApp.set('trust proxy', 1);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: process.env.WEB_ORIGIN?.split(',') ?? ['http://localhost:5173'],
    credentials: true,
  });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors: ValidationError[]) => {
        const firstError = errors[0];
        const firstMessage =
          firstError && firstError.constraints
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

  const swagger = new DocumentBuilder()
    .setTitle('Coreroll HR Portal API')
    .setVersion('0.0.1')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger));

  const port = Number(process.env.API_PORT ?? 3000);
  await app.listen(port, '0.0.0.0');

  const bootstrapLogger = new NestLogger('Bootstrap');
  bootstrapLogger.log(`API listening on :${port} — docs at /docs`);
}

void bootstrap();
