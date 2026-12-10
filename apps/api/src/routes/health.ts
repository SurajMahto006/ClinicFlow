import { Router } from 'express';
import type { HealthResponse, ReadyResponse } from '@clinicflow/shared';

export type ReadinessProbe = () => Promise<boolean>;

export function createHealthRouter(checkDatabaseReadiness: ReadinessProbe): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'clinicflow-api',
      timestamp: new Date().toISOString(),
    };
    res.status(200).json(payload);
  });

  router.get('/ready', async (_req, res, next) => {
    try {
      const isDatabaseUp = await checkDatabaseReadiness();
      const payload: ReadyResponse = {
        status: isDatabaseUp ? 'ready' : 'not_ready',
        checks: {
          database: isDatabaseUp ? 'up' : 'down',
        },
        timestamp: new Date().toISOString(),
      };

      res.status(isDatabaseUp ? 200 : 503).json(payload);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
