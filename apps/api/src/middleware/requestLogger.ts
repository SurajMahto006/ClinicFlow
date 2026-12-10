import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Request, RequestHandler } from 'express';

export function createRequestLogger(logger: Logger): RequestHandler {
  return pinoHttp({
    logger,
    genReqId: (req) => (req as Request).requestId ?? 'unknown',
    customAttributeKeys: {
      reqId: 'requestId',
    },
    autoLogging: {
      ignore: (req) => req.url === '/health',
    },
  });
}
