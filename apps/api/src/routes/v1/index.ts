import type { PrismaClient } from '@prisma/client';
import { Router, type RequestHandler } from 'express';
import { APPOINTMENT_DURATION_MINUTES, CLINIC_TIMEZONE } from '@clinicflow/shared';
import type { AppConfig } from '../../config/env.js';
import { createAuthenticateMiddleware } from '../../middleware/auth.js';
import {
  createAiSummaryRateLimitMiddleware,
  createAuthRateLimitMiddleware,
} from '../../middleware/security.js';
import {
  DisabledConsultationSummarizer,
  MockConsultationSummarizer,
  type ConsultationSummarizer,
} from '../../modules/ai-summary/aiSummary.service.js';
import { getActiveDoctorAppointmentIntervals } from '../../modules/appointments/appointment.service.js';
import type { OccupiedIntervalLookup } from '../../modules/scheduling/availability.service.js';
import { createAppointmentsRouter } from './appointments.js';
import { createAuthRouter } from './auth.js';
import { createDoctorAppointmentsRouter } from './doctorAppointments.js';
import { createDoctorsRouter } from './doctors.js';
import { createDoctorScheduleRouter } from './doctorSchedule.js';

export interface CreateV1RouterDeps {
  prisma: PrismaClient;
  config: AppConfig;
  authRateLimiter?: RequestHandler;
  aiRateLimiter?: RequestHandler;
  summarizer?: ConsultationSummarizer;
  occupiedIntervalLookup?: OccupiedIntervalLookup;
  nowProvider?: () => Date;
}

export function createV1Router(deps: CreateV1RouterDeps): Router {
  const router = Router();
  const authenticate = createAuthenticateMiddleware(deps.prisma, deps.config);
  const authRateLimiter =
    deps.authRateLimiter ?? createAuthRateLimitMiddleware(deps.config);
  const aiRateLimiter =
    deps.aiRateLimiter ?? createAiSummaryRateLimitMiddleware(deps.config);
  const summarizer =
    deps.summarizer ??
    (deps.config.AI_PROVIDER === 'disabled'
      ? new DisabledConsultationSummarizer()
      : new MockConsultationSummarizer());
  const occupiedIntervalLookup =
    deps.occupiedIntervalLookup ?? getActiveDoctorAppointmentIntervals(deps.prisma);

  router.get('/', (_req, res) => {
    res.status(200).json({
      service: 'clinicflow-api',
      version: 'v1',
      status: 'ok',
      clinicTimezone: CLINIC_TIMEZONE,
      appointmentDurationMinutes: APPOINTMENT_DURATION_MINUTES,
      aiEnabled: deps.config.AI_PROVIDER !== 'disabled',
    });
  });

  router.use(
    '/auth',
    createAuthRouter({
      prisma: deps.prisma,
      config: deps.config,
      authenticate,
      authRateLimiter,
    }),
  );

  router.use(
    '/doctors',
    createDoctorsRouter({
      prisma: deps.prisma,
      authenticate,
      occupiedIntervalLookup,
      nowProvider: deps.nowProvider,
    }),
  );

  router.use(
    '/doctor/schedule',
    createDoctorScheduleRouter({
      prisma: deps.prisma,
      authenticate,
      nowProvider: deps.nowProvider,
    }),
  );

  router.use(
    '/appointments',
    createAppointmentsRouter({
      prisma: deps.prisma,
      authenticate,
      nowProvider: deps.nowProvider,
    }),
  );

  router.use(
    '/doctor/appointments',
    createDoctorAppointmentsRouter({
      prisma: deps.prisma,
      authenticate,
      summarizer,
      aiRateLimiter,
      aiTimeoutMs: deps.config.AI_REQUEST_TIMEOUT_MS,
      nowProvider: deps.nowProvider,
    }),
  );

  return router;
}
