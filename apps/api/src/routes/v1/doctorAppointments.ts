import type { PrismaClient } from '@prisma/client';
import { Router, type Request, type RequestHandler } from 'express';
import type { DoctorTransitionTargetStatus } from '@clinicflow/shared';
import { z } from 'zod';
import { BadRequestError, UnauthorizedError } from '../../lib/errors.js';
import { requireRole } from '../../middleware/auth.js';
import { requireCsrfToken } from '../../middleware/csrf.js';
import {
  listDoctorQueue,
  updateDoctorAppointmentStatus,
} from '../../modules/appointments/appointment.service.js';
import {
  generateAiSummary,
  MockConsultationSummarizer,
  reviewAiSummary,
  type ConsultationSummarizer,
} from '../../modules/ai-summary/aiSummary.service.js';
import {
  getConsultationNote,
  saveConsultationNote,
} from '../../modules/consultations/consultation.service.js';
import type { RequestMetadata } from '../../modules/auth/auth.service.js';

const uuidParamSchema = z.string().uuid('Invalid appointment ID format');

function extractRequestMeta(req: Request): RequestMetadata {
  return {
    ipAddress: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
    requestId: req.requestId ?? null,
  };
}

function parseAppointmentId(raw: string | undefined): string {
  const parsed = uuidParamSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BadRequestError('Invalid appointmentId parameter.');
  }
  return parsed.data;
}

export interface CreateDoctorAppointmentsRouterDeps {
  prisma: PrismaClient;
  authenticate: RequestHandler;
  summarizer?: ConsultationSummarizer;
  aiRateLimiter?: RequestHandler;
  aiTimeoutMs?: number;
  nowProvider?: () => Date;
}

export function createDoctorAppointmentsRouter(
  deps: CreateDoctorAppointmentsRouterDeps,
): Router {
  const router = Router();
  const summarizer = deps.summarizer ?? new MockConsultationSummarizer();
  const aiRateLimiter: RequestHandler =
    deps.aiRateLimiter ?? ((_req, _res, next) => next());
  router.use(deps.authenticate, requireRole('DOCTOR'));

  router.get('/', async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const result = await listDoctorQueue(
        deps.prisma,
        req.auth,
        req.query,
        deps.nowProvider,
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:appointmentId/status', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const appointmentId = parseAppointmentId(req.params.appointmentId);
      const appointment = await updateDoctorAppointmentStatus(
        deps.prisma,
        req.auth,
        appointmentId,
        req.body,
        extractRequestMeta(req),
        deps.nowProvider,
      );
      res.status(200).json({ appointment });
    } catch (error) {
      next(error);
    }
  });

  const makeTransitionHandler = (
    targetStatus: DoctorTransitionTargetStatus,
  ): RequestHandler => {
    return async (req, res, next) => {
      try {
        if (!req.auth) {
          throw new UnauthorizedError('Authentication required.');
        }
        const appointmentId = parseAppointmentId(req.params.appointmentId);
        const appointment = await updateDoctorAppointmentStatus(
          deps.prisma,
          req.auth,
          appointmentId,
          { status: targetStatus },
          extractRequestMeta(req),
          deps.nowProvider,
        );
        res.status(200).json({ appointment });
      } catch (error) {
        next(error);
      }
    };
  };

  router.post(
    '/:appointmentId/check-in',
    requireCsrfToken,
    makeTransitionHandler('CHECKED_IN'),
  );
  router.post(
    '/:appointmentId/start',
    requireCsrfToken,
    makeTransitionHandler('IN_PROGRESS'),
  );
  router.post(
    '/:appointmentId/complete',
    requireCsrfToken,
    makeTransitionHandler('COMPLETED'),
  );

  router.get('/:appointmentId/consultation', async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const appointmentId = parseAppointmentId(req.params.appointmentId);
      const consultation = await getConsultationNote(
        deps.prisma,
        req.auth,
        appointmentId,
      );
      res.status(200).json(consultation);
    } catch (error) {
      next(error);
    }
  });

  router.put('/:appointmentId/notes', requireCsrfToken, async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const appointmentId = parseAppointmentId(req.params.appointmentId);
      const { created, consultation } = await saveConsultationNote(
        deps.prisma,
        req.auth,
        appointmentId,
        req.body,
        extractRequestMeta(req),
        deps.nowProvider,
      );
      res.status(created ? 201 : 200).json(consultation);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/:appointmentId/ai-summary/generate',
    requireCsrfToken,
    aiRateLimiter,
    async (req, res, next) => {
      try {
        if (!req.auth) {
          throw new UnauthorizedError('Authentication required.');
        }
        const appointmentId = parseAppointmentId(req.params.appointmentId);
        const consultation = await generateAiSummary(
          deps.prisma,
          summarizer,
          req.auth,
          appointmentId,
          req.body,
          extractRequestMeta(req),
          {
            timeoutMs: deps.aiTimeoutMs,
            nowProvider: deps.nowProvider,
          },
        );
        res.status(200).json(consultation);
      } catch (error) {
        next(error);
      }
    },
  );

  router.put(
    '/:appointmentId/ai-summary/review',
    requireCsrfToken,
    async (req, res, next) => {
      try {
        if (!req.auth) {
          throw new UnauthorizedError('Authentication required.');
        }
        const appointmentId = parseAppointmentId(req.params.appointmentId);
        const consultation = await reviewAiSummary(
          deps.prisma,
          req.auth,
          appointmentId,
          req.body,
          extractRequestMeta(req),
          deps.nowProvider,
        );
        res.status(200).json(consultation);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
