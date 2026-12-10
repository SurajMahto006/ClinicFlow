import type { PrismaClient } from '@prisma/client';
import { Router, type RequestHandler } from 'express';
import { doctorSlotsQuerySchema } from '@clinicflow/shared';
import { z } from 'zod';
import { BadRequestError } from '../../lib/errors.js';
import {
  getActiveDoctorById,
  listActiveDoctors,
} from '../../modules/doctors/doctorDirectory.service.js';
import {
  emptyOccupiedIntervalLookup,
  getDoctorSlots,
  type OccupiedIntervalLookup,
} from '../../modules/scheduling/availability.service.js';

const uuidParamSchema = z.string().uuid('Invalid doctor ID format');

export interface CreateDoctorsRouterDeps {
  prisma: PrismaClient;
  authenticate: RequestHandler;
  occupiedIntervalLookup?: OccupiedIntervalLookup;
  nowProvider?: () => Date;
}

export function createDoctorsRouter(deps: CreateDoctorsRouterDeps): Router {
  const router = Router();
  const occupiedIntervalLookup =
    deps.occupiedIntervalLookup ?? emptyOccupiedIntervalLookup;

  router.get('/', async (_req, res, next) => {
    try {
      const doctors = await listActiveDoctors(deps.prisma);
      res.status(200).json({ doctors });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:doctorId', async (req, res, next) => {
    try {
      const doctorIdParsed = uuidParamSchema.safeParse(req.params.doctorId);
      if (!doctorIdParsed.success) {
        throw new BadRequestError('Invalid doctorId parameter.');
      }

      const doctor = await getActiveDoctorById(deps.prisma, doctorIdParsed.data);
      res.status(200).json({ doctor });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:doctorId/slots', deps.authenticate, async (req, res, next) => {
    try {
      const doctorIdParsed = uuidParamSchema.safeParse(req.params.doctorId);
      if (!doctorIdParsed.success) {
        throw new BadRequestError('Invalid doctorId parameter.');
      }

      const queryParsed = doctorSlotsQuerySchema.safeParse(req.query);
      if (!queryParsed.success) {
        const details: Record<string, string> = {};
        for (const issue of queryParsed.error.issues) {
          details[issue.path.join('.') || 'query'] = issue.message;
        }
        throw new BadRequestError('Invalid slots query parameters.', details);
      }

      const result = await getDoctorSlots(
        deps.prisma,
        doctorIdParsed.data,
        queryParsed.data.date,
        {
          now: deps.nowProvider ? deps.nowProvider() : undefined,
          occupiedIntervalLookup,
        },
      );

      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
