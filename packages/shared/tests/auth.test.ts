import { describe, expect, it } from 'vitest';
import {
  USER_ROLES,
  loginSchema,
  registerPatientSchema,
} from '../src/index.js';

describe('shared auth contracts', () => {
  it('restricts V1 roles to PATIENT and DOCTOR', () => {
    expect(USER_ROLES).toEqual(['PATIENT', 'DOCTOR']);
  });

  it('validates UQ-09 patient registration fields and rejects unexpected role injection', () => {
    const valid = registerPatientSchema.safeParse({
      fullName: '  Aarav Test  ',
      email: '  Aarav.Test@Example.Invalid ',
      password: 'StrongPassword123',
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.fullName).toBe('Aarav Test');
      expect(valid.data.email).toBe('aarav.test@example.invalid');
      expect(valid.data.phone).toBeUndefined();
    }

    const withRoleInjection = registerPatientSchema.safeParse({
      fullName: 'Aarav Test',
      email: 'aarav@example.invalid',
      password: 'StrongPassword123',
      role: 'DOCTOR',
    });
    expect(withRoleInjection.success).toBe(false);

    const withDob = registerPatientSchema.safeParse({
      fullName: 'Aarav Test',
      email: 'aarav@example.invalid',
      password: 'StrongPassword123',
      dateOfBirth: '1990-01-01',
    });
    expect(withDob.success).toBe(false);
  });

  it('normalizes email on login', () => {
    const parsed = loginSchema.parse({
      email: 'Doctor.Test@Example.Invalid ',
      password: 'SecretPassword123',
    });
    expect(parsed.email).toBe('doctor.test@example.invalid');
  });
});
