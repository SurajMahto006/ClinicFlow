import { z } from 'zod';

/**
 * V1 application roles (UQ-02: no receptionist/front-desk role in V1).
 */
export const USER_ROLES = ['PATIENT', 'DOCTOR'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const CSRF_COOKIE_NAME = 'cf_csrf' as const;
export const CSRF_HEADER_NAME = 'x-csrf-token' as const;

export const passwordPolicySchema = z
  .string()
  .min(10, 'Password must be at least 10 characters long')
  .max(128, 'Password must not exceed 128 characters');

export const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Valid email address is required')
  .max(254, 'Email must not exceed 254 characters');

/**
 * UQ-09: Initial patient registration fields are fullName, email, password,
 * and optional phone. Date of birth and gender are excluded.
 */
export const registerPatientSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(120, 'Full name must not exceed 120 characters'),
    email: normalizedEmailSchema,
    password: passwordPolicySchema,
    phone: z
      .string()
      .trim()
      .regex(/^[+\d\s()-]{7,20}$/, 'Phone number must be 7 to 20 valid characters')
      .optional(),
  })
  .strict();

export type RegisterPatientInput = z.infer<typeof registerPatientSchema>;

export const loginSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: passwordPolicySchema,
  })
  .strict();

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export interface PatientProfileSummary {
  id: string;
  fullName: string;
  phone: string | null;
}

export interface DoctorProfileSummary {
  id: string;
  fullName: string;
  specialization: string;
  qualifications: string | null;
  bio: string | null;
  isAcceptingBookings: boolean;
}

export interface AuthenticatedUserDto {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  emailVerifiedAt: string | null;
  patientProfile: PatientProfileSummary | null;
  doctorProfile: DoctorProfileSummary | null;
}

export interface AuthSessionResponse {
  user: AuthenticatedUserDto;
}
