import { Prisma, type PrismaClient } from '@prisma/client';
import {
  normalizedEmailSchema,
  passwordPolicySchema,
  type DoctorProfileSummary,
} from '@clinicflow/shared';
import { z } from 'zod';
import { BadRequestError, ConflictError } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { recordAuditEvent } from '../audit/audit.service.js';

export const provisionDoctorSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(120, 'Full name must not exceed 120 characters'),
    email: normalizedEmailSchema,
    password: passwordPolicySchema,
    specialization: z
      .string()
      .trim()
      .min(2, 'Specialization must be at least 2 characters')
      .max(120, 'Specialization must not exceed 120 characters'),
    qualifications: z.string().trim().max(255).optional(),
    bio: z.string().trim().max(2000).optional(),
  })
  .strict();

export type ProvisionDoctorInput = z.infer<typeof provisionDoctorSchema>;

export interface ProvisionedDoctorResult {
  userId: string;
  email: string;
  role: 'DOCTOR';
  doctorProfile: DoctorProfileSummary;
}

/**
 * Controlled doctor provisioning service (UQ-01).
 * Exposed only to authorized administrative workflows/CLI—never via public signup.
 */
export async function provisionDoctor(
  prisma: PrismaClient,
  rawInput: unknown,
  actor: { actorUserId?: string | null; requestId?: string | null } = {},
): Promise<ProvisionedDoctorResult> {
  const parsed = provisionDoctorSchema.safeParse(rawInput);
  if (!parsed.success) {
    const details: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      details[issue.path.join('.') || 'input'] = issue.message;
    }
    throw new BadRequestError('Invalid doctor provisioning input.', details);
  }

  const input = parsed.data;
  const passwordHash = await hashPassword(input.password);

  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          role: 'DOCTOR',
          isActive: true,
          doctorProfile: {
            create: {
              fullName: input.fullName,
              specialization: input.specialization,
              qualifications: input.qualifications ?? null,
              bio: input.bio ?? null,
              isAcceptingBookings: true,
            },
          },
        },
        include: { doctorProfile: true },
      });

      if (!user.doctorProfile) {
        throw new Error('Doctor profile creation failed.');
      }

      await recordAuditEvent(tx, {
        actorUserId: actor.actorUserId ?? null,
        actorRole: 'ADMIN_CLI',
        action: 'DOCTOR_PROVISIONED',
        resourceType: 'doctor_profile',
        resourceId: user.doctorProfile.id,
        metadata: {
          targetUserId: user.id,
          specialization: user.doctorProfile.specialization,
        },
        requestId: actor.requestId ?? null,
      });

      return {
        userId: user.id,
        email: user.email,
        role: 'DOCTOR',
        doctorProfile: {
          id: user.doctorProfile.id,
          fullName: user.doctorProfile.fullName,
          specialization: user.doctorProfile.specialization,
          qualifications: user.doctorProfile.qualifications,
          bio: user.doctorProfile.bio,
          isAcceptingBookings: user.doctorProfile.isAcceptingBookings,
        },
      };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictError('A user with this email already exists.');
    }
    throw error;
  }
}
