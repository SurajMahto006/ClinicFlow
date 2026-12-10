import type { PrismaClient } from '@prisma/client';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { BadRequestError, UnauthorizedError } from '../../lib/errors.js';
import { requireRole } from '../../middleware/auth.js';
import { requireCsrfToken } from '../../middleware/csrf.js';
import {
  bookAppointment,
  cancelAppointment,
  getAppointmentById,
  listPatientAppointments,
} from '../../modules/appointments/appointment.service.js';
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

export interface CreateAppointmentsRouterDeps {
  prisma: PrismaClient;
  authenticate: RequestHandler;
  nowProvider?: () => Date;
}

export function createAppointmentsRouter(
  deps: CreateAppointmentsRouterDeps,
): Router {
  const router = Router();
  const requirePatient = requireRole('PATIENT');

  router.use(deps.authenticate);

  router.post(
    '/',
    requirePatient,
    requireCsrfToken,
    async (req, res, next) => {
      try {
        if (!req.auth) {
          throw new UnauthorizedError('Authentication required.');
        }
        const appointment = await bookAppointment(
          deps.prisma,
          req.auth,
          req.body,
          extractRequestMeta(req),
          deps.nowProvider,
        );
        res.status(201).json({ appointment });
      } catch (error) {
        next(error);
      }
    },
  );

  const handleListPatientAppointments: RequestHandler = async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const result = await listPatientAppointments(
        deps.prisma,
        req.auth,
        req.query,
        deps.nowProvider,
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  router.get('/me', requirePatient, handleListPatientAppointments);
  router.get('/my', requirePatient, handleListPatientAppointments);

  router.get('/:appointmentId', async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const appointmentId = parseAppointmentId(req.params.appointmentId);
      const appointment = await getAppointmentById(
        deps.prisma,
        req.auth,
        appointmentId,
      );
      res.status(200).json({ appointment });
    } catch (error) {
      next(error);
    }
  });

  const handleCancel: RequestHandler = async (req, res, next) => {
    try {
      if (!req.auth) {
        throw new UnauthorizedError('Authentication required.');
      }
      const appointmentId = parseAppointmentId(req.params.appointmentId);
      const appointment = await cancelAppointment(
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
  };

  router.patch('/:appointmentId/cancel', requireCsrfToken, handleCancel);
  router.post('/:appointmentId/cancel', requireCsrfToken, handleCancel);

  return router;
}
