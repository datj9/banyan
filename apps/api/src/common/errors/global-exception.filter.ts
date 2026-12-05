import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { StructuredHttpException } from '@/common/errors/structured-http.exception';

/** Generic messages for 401/403/404 — must not echo any controller-supplied PII. */
const SAFE_MESSAGES: Record<number, string> = {
  401: 'Authentication required.',
  403: 'You do not have permission to perform this action.',
  404: 'The requested resource was not found.',
};

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (exception instanceof StructuredHttpException) {
      const body = exception.getResponse() as Record<string, unknown>;
      response.status(exception.getStatus()).json(body);
      return;
    }

    if (exception instanceof UnauthorizedException || exception instanceof ForbiddenException) {
      this.logger.warn({ status: exception.getStatus() }, 'auth/permission exception');
      const statusCode = exception.getStatus();
      response.status(statusCode).json({
        statusCode,
        error: exception.name.replace('Exception', ''),
        message: SAFE_MESSAGES[statusCode] ?? 'Access denied.',
      });
      return;
    }

    if (exception instanceof NotFoundException) {
      this.logger.warn({ message: exception.message }, 'not found exception');
      response.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        error: 'Not Found',
        message: SAFE_MESSAGES[404],
      });
      return;
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();

      // ValidationPipe emits { message: string[] } when it collects constraint violations.
      // We detect this shape and emit VALIDATION_FAILED with the first message + field.
      if (
        typeof rawResponse === 'object' &&
        rawResponse !== null &&
        'message' in rawResponse &&
        Array.isArray((rawResponse as Record<string, unknown>).message)
      ) {
        const messages = (rawResponse as { message: string[]; _field?: string }).message;
        const firstMessage = messages[0] ?? 'Validation failed';
        const field = (rawResponse as { _field?: string })._field;

        const body: Record<string, unknown> = {
          statusCode,
          error: 'Bad Request',
          message: firstMessage,
          code: 'VALIDATION_FAILED',
        };
        if (field) body.field = field;
        response.status(statusCode).json(body);
        return;
      }

      // Standard HttpException: pass through the existing shape for backwards compat.
      // Do NOT add a code field here (grill §Backwards compatibility).
      const legacyBody =
        typeof rawResponse === 'string'
          ? { statusCode, error: exception.name.replace('Exception', ''), message: rawResponse }
          : rawResponse;
      response.status(statusCode).json(legacyBody);
      return;
    }

    // Uncaught / unexpected errors: log with full stack, respond with safe generic message.
    const errorMessage = exception instanceof Error ? exception.message : String(exception);
    const stack = exception instanceof Error ? exception.stack : undefined;
    this.logger.error({ error: errorMessage, stack }, 'Unhandled exception');

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: 'Internal Server Error',
      message: 'Something went wrong. Please try again.',
      code: 'INTERNAL_ERROR',
    });
  }
}
