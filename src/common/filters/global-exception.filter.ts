import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { DomainError, type ErrorKind } from '../../core/contracts/domain-error';
import { serializeError } from '../../core/logging/logging.module';
import type { AppRequest } from '../types/authenticated-request';

const KIND_STATUS: Record<ErrorKind, number> = {
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  unavailable: 503,
};

const STATUS_CODE: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'VALIDATION_FAILED',
  429: 'TOO_MANY_REQUESTS',
  503: 'UNAVAILABLE',
};

interface Problem {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<AppRequest>();
    const response = http.getResponse<Response>();
    const problem = toProblem(exception);

    if (problem.status >= 500) {
      const err = exception instanceof Error ? exception : new Error('Non-error thrown');
      this.logger.error(
        { requestId: request.id, error: serializeError(err) },
        'Unhandled exception',
      );
    }
    if (response.headersSent) return;
    response.status(problem.status).json({
      success: false,
      error: { code: problem.code, message: problem.message, details: problem.details },
      meta: { requestId: request.id, timestamp: new Date().toISOString() },
    });
  }
}

function toProblem(exception: unknown): Problem {
  if (exception instanceof DomainError) {
    return {
      status: KIND_STATUS[exception.kind],
      code: exception.code,
      message: exception.message,
      details: exception.details,
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status >= 500) return internal(status);
    const body = exception.getResponse();
    const details = typeof body === 'object' && 'details' in body ? body.details : undefined;
    return {
      status,
      code: details ? 'VALIDATION_FAILED' : (STATUS_CODE[status] ?? 'REQUEST_FAILED'),
      message: details ? 'Request validation failed' : exception.message,
      details,
    };
  }
  // Body-parser errors (malformed JSON, oversized body) are not HttpExceptions.
  const parsed = exception as { status?: unknown; expose?: unknown; type?: unknown } | null;
  const status = parsed?.status;
  if (
    parsed?.expose === true &&
    typeof parsed.type === 'string' &&
    typeof status === 'number' &&
    status < 500
  ) {
    return {
      status,
      code: STATUS_CODE[status] ?? 'REQUEST_FAILED',
      message: 'The request body could not be read',
    };
  }
  return internal(500);
}

const internal = (status: number): Problem => ({
  status,
  code: STATUS_CODE[status] ?? 'INTERNAL_ERROR',
  message: 'An unexpected error occurred',
});
