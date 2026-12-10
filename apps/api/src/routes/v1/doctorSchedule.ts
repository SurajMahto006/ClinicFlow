import type { PrismaClient } from '@prisma/client';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { BadRequestError, UnauthorizedError } from '../../lib/errors.js';
import { requireRole } from '../../middleware/auth.js';
import { requireCsrfToken } from '../../middleware/csrf.js';
import type { RequestMetadata } from '../../modules/auth/auth.service.js';
import {
  createBlockedSlot,
  createDoctorHoliday,
  deleteBlockedSlot,
  deleteDoctorHoliday,
  deleteScheduleException,
  getDoctorSchedule,
  replaceWeeklySchedule,
  upsertScheduleException,
} from '../../modules/scheduling/schedule.service.js';

const uuidParamSchema = z.string().uuid('Invalid identifier format');

function extractRequestMeta(req: Request): RequestMetadata {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
    requestId: req.requestId ?? null,
  };
}

function parseUuidParam(value: string | undefined, label: string): string {
  const parsed = uuidParamSchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestError(`Invalid ${label} parameter.`);
  }
  return parsed.data;
}

export interface CreateDoctorScheduleRouterDeps {
  prisma: PrismaClient;
  authenticate: RequestHandler;
  nowProvider?: () => Date;
}

export function createDoctorScheduleRouter(
  deps: CreateDoctorScheduleRouterDeps,
): Router {
  const router = Router();
  const requireDoctor = requireRole('DOCTOR');

  router.use(deps.authenticate, requireDoctor);

  router.get('/', async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const schedule = await getDoctorSchedule(deps.prisma, req.auth, req.query);
      res.status(200).json(schedule);
    } catch (error) {
      next(error);
    }
  });

  router.put('/weekly', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const weeklySchedules = await replaceWeeklySchedule(
        deps.prisma,
        req.auth,
        req.body,
        extractRequestMeta(req),
        deps.nowProvider,
      );
      res.status(200).json({ weeklySchedules });
    } catch (error) {
      next(error);
    }
  });

  router.post('/exceptions', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const exception = await upsertScheduleException(
        deps.prisma,
        req.auth,
        req.body,
        extractRequestMeta(req),
      );
      res.status(200).json({ exception });
    } catch (error) {
      next(error);
    }
  });

  router.delete(
    '/exceptions/:exceptionId',
    requireCsrfToken,
    async (req, res, next) => {
      try {
        if (!req.auth) {
          throw new UnauthorizedError('Authentication required.');
        }
        const exceptionId = parseUuidParam(req.params.exceptionId, 'exceptionId');
        await deleteScheduleException(
          deps.prisma,
          req.auth,
          exceptionId,
          extractRequestMeta(req),
        );
        res.status(200).json({ status: 'deleted' });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post('/holidays', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const holiday = await createDoctorHoliday(
        deps.prisma,
        req.auth,
        req.body,
        extractRequestMeta(req),
      );
      res.status(201).json({ holiday });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/holidays/:holidayId', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const holidayId = parseUuidParam(req.params.holidayId, 'holidayId');
      await deleteDoctorHoliday(
        deps.prisma,
        req.auth,
        holidayId,
        extractRequestMeta(req),
      );
      res.status(200).json({ status: 'deleted' });
    } catch (error) {
      next(error);
    }
  });

  router.post('/blocks', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const block = await createBlockedSlot(
        deps.prisma,
        req.auth,
        req.body,
        extractRequestMeta(req),
      );
      res.status(201).json({ block });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/blocks/:blockId', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const blockId = parseUuidParam(req.params.blockId, 'blockId');
      await deleteBlockedSlot(
        deps.prisma,
        req.auth,
        blockId,
        extractRequestMeta(req),
      );
      res.status(200).json({ status: 'deleted' });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
