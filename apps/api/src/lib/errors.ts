import { Prisma } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorEnvelope } from '@clinicflow/shared';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;
  public readonly isOperational: boolean;

  constructor(options: {
    statusCode: number;
    code: string;
    message: string;
    details?: Record<string, unknown>;
    isOperational?: boolean;
  }) {
    super(options.message);
    this.name = this.constructor.name;
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.details = options.details;
    this.isOperational = options.isOperational ?? true;
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Invalid request', details?: Record<string, unknown>) {
    super({ statusCode: 400, code: 'BAD_REQUEST', message, details });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super({ statusCode: 401, code: 'UNAUTHORIZED', message });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super({ statusCode: 404, code: 'NOT_FOUND', message });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super({ statusCode: 403, code: 'FORBIDDEN', message });
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', code = 'CONFLICT') {
    super({ statusCode: 409, code, message });
  }
}

export class UnprocessableEntityError extends AppError {
  constructor(message = 'Domain rule violation', code = 'UNPROCESSABLE_ENTITY') {
    super({ statusCode: 422, code, message });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    message = 'Service temporarily unavailable',
    code = 'SERVICE_UNAVAILABLE',
  ) {
    super({ statusCode: 503, code, message });
  }
}

export class BadGatewayError extends AppError {
  constructor(message = 'Upstream provider error', code = 'BAD_GATEWAY') {
    super({ statusCode: 502, code, message });
  }
}

export function buildErrorEnvelope(options: {
  code: string;
  message: string;
  requestId: string;
  details?: Record<string, unknown>;
}): ApiErrorEnvelope {
  return {
    error: {
      code: options.code,
      message: options.message,
      ...(options.details ? { details: options.details } : {}),
      requestId: options.requestId,
    },
  };
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.requestId ?? 'unknown';

  if (err instanceof AppError && err.isOperational) {
    if (err.statusCode >= 500) {
      req.log?.error({ err, requestId, code: err.code }, err.message);
    } else {
      req.log?.warn({ requestId, code: err.code, statusCode: err.statusCode }, err.message);
    }

    res.status(err.statusCode).json(
      buildErrorEnvelope({
        code: err.code,
        message: err.message,
        details: err.details,
        requestId,
      }),
    );
    return;
  }

  // Handle malformed JSON bodies cleanly without leaking internal parser details
  if (
    err instanceof SyntaxError &&
    'status' in err &&
    (err as { status?: number }).status === 400
  ) {
    res.status(400).json(
      buildErrorEnvelope({
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
        requestId,
      }),
    );
    return;
  }

  // Mask transient database connectivity/pool timeouts as 503 without leaking credentials or hosts
  const TRANSIENT_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);
  if (
    err instanceof Prisma.PrismaClientInitializationError ||
    (err instanceof Prisma.PrismaClientKnownRequestError &&
      TRANSIENT_PRISMA_CODES.has(err.code))
  ) {
    req.log?.error({ err, requestId }, 'Database connectivity unavailable');
    res.status(503).json(
      buildErrorEnvelope({
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database service is temporarily unavailable. Please try again shortly.',
        requestId,
      }),
    );
    return;
  }

  req.log?.error({ err, requestId }, 'Unhandled server error');

  res.status(500).json(
    buildErrorEnvelope({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
      requestId,
    }),
  );
}
