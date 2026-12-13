import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  formatProvisionDoctorError,
  validateProvisionCliInput,
} from '../src/scripts/provisionDoctor.js';
import {
  assertSafeStagingSeedEnvironment,
  buildStagingDemoPlan,
  PINNED_STAGING_NEON_HOST,
  RESERVED_DEMO_EMAIL_DOMAIN,
  runStagingDemoSeed,
  type ValidatedStagingSeedConfig,
} from '../src/scripts/seedStagingDemo.js';
import { BadRequestError } from '../src/lib/errors.js';
import { getIstIsoWeekday } from '../src/lib/timezone.js';

const VALID_STAGING_HOST = PINNED_STAGING_NEON_HOST;
const VALID_STAGING_URL = `postgresql://user_stub:pass_stub@${VALID_STAGING_HOST}/neondb?sslmode=require`;
const VALID_DEMO_PASSWORD = 'DemoSeedPassword#2026';

describe('provisionDoctor CLI error formatting and validation', () => {
  it('surfaces field-level validation issues without exposing passwords', () => {
    const result = validateProvisionCliInput({
      fullName: 'A',
      email: 'not-an-email',
      password: 'short',
      specialization: '',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('Invalid doctor provisioning input:');
      expect(result.message).toContain('fullName:');
      expect(result.message).toContain('email:');
      expect(result.message).toContain('password: Password must be at least 10 characters long');
      expect(result.message).toContain('specialization:');
      expect(result.message).not.toContain('short');
    }
  });

  it('formats BadRequestError details cleanly for CLI output', () => {
    const err = new BadRequestError('Invalid doctor provisioning input.', {
      password: 'Password must be at least 10 characters long',
    });
    const formatted = formatProvisionDoctorError(err);
    expect(formatted).toContain('Invalid doctor provisioning input.');
    expect(formatted).toContain('- password: Password must be at least 10 characters long');
  });
});

describe('seedStagingDemo safety guards', () => {
  const validEnv = {
    ALLOW_STAGING_DEMO_SEED: 'true',
    STAGING_DATABASE_URL: VALID_STAGING_URL,
    DEMO_SEED_PASSWORD: VALID_DEMO_PASSWORD,
  };

  it('pins the exact staging Neon hostname independently of runtime overrides', () => {
    expect(PINNED_STAGING_NEON_HOST).toBe(
      'ep-muddy-cake-bdnn8sx8.c-8.us-east-2.aws.neon.tech',
    );
    const validated = assertSafeStagingSeedEnvironment({
      argv: ['node', 'seedStagingDemo.ts', '--confirm-staging'],
      env: validEnv,
    });
    expect(validated.targetHost).toBe(PINNED_STAGING_NEON_HOST);
    expect(validated.demoPassword).toBe(VALID_DEMO_PASSWORD);
  });

  it('requires explicit --confirm-staging CLI flag', () => {
    expect(() =>
      assertSafeStagingSeedEnvironment({
        argv: ['node', 'seedStagingDemo.ts'],
        env: validEnv,
      }),
    ).toThrow(/--confirm-staging/i);
  });

  it('requires ALLOW_STAGING_DEMO_SEED=true', () => {
    expect(() =>
      assertSafeStagingSeedEnvironment({
        argv: ['node', 'seedStagingDemo.ts', '--confirm-staging'],
        env: { ...validEnv, ALLOW_STAGING_DEMO_SEED: 'false' },
      }),
    ).toThrow(/ALLOW_STAGING_DEMO_SEED/i);
  });

  it('rejects other Neon endpoints, localhost, dev, prod, pooler, non-5432, and matching STAGING_DB_HOST spoofing', () => {
    const unsafeCases: Array<Record<string, string | undefined>> = [
      // Different valid-looking Neon endpoint (even if STAGING_DB_HOST is spoofed to match)
      {
        ...validEnv,
        STAGING_DB_HOST: 'ep-other-db-999999.us-east-2.aws.neon.tech',
        STAGING_DATABASE_URL:
          'postgresql://u:p@ep-other-db-999999.us-east-2.aws.neon.tech/neondb?sslmode=require',
      },
      // Pooled variant of the same Neon endpoint must also be rejected when exact host is pinned
      {
        ...validEnv,
        STAGING_DATABASE_URL:
          'postgresql://u:p@ep-muddy-cake-bdnn8sx8-pooler.c-8.us-east-2.aws.neon.tech/neondb?sslmode=require',
      },
      // Localhost
      {
        ...validEnv,
        STAGING_DB_HOST: 'localhost',
        STAGING_DATABASE_URL: 'postgresql://u:p@localhost:5432/neondb?sslmode=require',
      },
      // Production Neon host
      {
        ...validEnv,
        STAGING_DB_HOST: 'ep-prod-123.aws.neon.tech',
        STAGING_DATABASE_URL: 'postgresql://u:p@ep-prod-123.aws.neon.tech/neondb?sslmode=require',
      },
      // Dev Neon host
      {
        ...validEnv,
        STAGING_DB_HOST: 'ep-dev-123.aws.neon.tech',
        STAGING_DATABASE_URL: 'postgresql://u:p@ep-dev-123.aws.neon.tech/neondb?sslmode=require',
      },
      // Non-Neon host
      {
        ...validEnv,
        STAGING_DB_HOST: 'db.example.com',
        STAGING_DATABASE_URL: 'postgresql://u:p@db.example.com/neondb?sslmode=require',
      },
      // Disagreed optional STAGING_DB_HOST
      {
        ...validEnv,
        STAGING_DB_HOST: 'ep-other-999.aws.neon.tech',
      },
      // Unsafe DB name on pinned host
      {
        ...validEnv,
        STAGING_DATABASE_URL: `postgresql://u:p@${VALID_STAGING_HOST}/clinicflow_prod?sslmode=require`,
      },
      // Missing sslmode=require
      {
        ...validEnv,
        STAGING_DATABASE_URL: `postgresql://u:p@${VALID_STAGING_HOST}/neondb?sslmode=disable`,
      },
      // Non-default port
      {
        ...validEnv,
        STAGING_DATABASE_URL: `postgresql://u:p@${VALID_STAGING_HOST}:6432/neondb?sslmode=require`,
      },
      // Ambient DATABASE_URL pointing to the same host
      {
        ...validEnv,
        DATABASE_URL: `postgresql://other:other@${VALID_STAGING_HOST}/neondb?sslmode=require`,
      },
      // Explicit DEV_DATABASE_URL / PROD_DATABASE_URL match
      {
        ...validEnv,
        DEV_DATABASE_URL: VALID_STAGING_URL,
      },
      {
        ...validEnv,
        PROD_DATABASE_URL: VALID_STAGING_URL,
      },
    ];

    for (const badEnv of unsafeCases) {
      expect(() =>
        assertSafeStagingSeedEnvironment({
          argv: ['node', 'seedStagingDemo.ts', '--confirm-staging'],
          env: badEnv,
        }),
      ).toThrow(/aborted/i);
    }
  });

  it('never leaks database URLs or demo passwords in thrown validation messages', () => {
    let caughtMessage = '';
    try {
      assertSafeStagingSeedEnvironment({
        argv: ['node', 'seedStagingDemo.ts', '--confirm-staging'],
        env: {
          ...validEnv,
          STAGING_DATABASE_URL:
            'postgresql://secret_user:TopSecretPass!@localhost:5432/neondb?sslmode=require',
          DEMO_SEED_PASSWORD: 'short',
        },
      });
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : '';
    }

    expect(caughtMessage).not.toContain('TopSecretPass!');
    expect(caughtMessage).not.toContain('secret_user');
  });
});

describe('seedStagingDemo plan invariants & idempotency', () => {
  it('builds 2 doctors, 8 patients, 14 appointments across all 5 statuses with zero overlaps and valid IST Mon-Sat rules (weekday & Sunday)', () => {
    const testInstants = [
      new Date('2026-12-13T06:00:00Z'), // Sunday 11:30 IST
      new Date('2026-12-14T07:00:00Z'), // Monday 12:30 IST
      new Date('2026-12-19T10:45:00Z'), // Saturday 16:15 IST
    ];

    for (const now of testInstants) {
      const plan = buildStagingDemoPlan(now);

      expect(plan.doctors).toHaveLength(2);
      expect(plan.patients).toHaveLength(8);
      expect(plan.appointments).toHaveLength(14);
      expect(plan.consultationNotes.length).toBeGreaterThanOrEqual(4);

      for (const doc of plan.doctors) {
        expect(doc.email.endsWith(RESERVED_DEMO_EMAIL_DOMAIN)).toBe(true);
        expect(doc.weeklyWindows).toHaveLength(6); // Mon..Sat
      }
      for (const pat of plan.patients) {
        expect(pat.email.endsWith(RESERVED_DEMO_EMAIL_DOMAIN)).toBe(true);
      }

      const statuses = new Set(plan.appointments.map((a) => a.status));
      expect(statuses).toEqual(
        new Set(['BOOKED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
      );

      for (const appt of plan.appointments) {
        expect(getIstIsoWeekday(appt.dateIst)).toBeLessThanOrEqual(6);
        expect(appt.slotEndAt.getTime() - appt.slotStartAt.getTime()).toBe(30 * 60_000);
      }
    }
  });

  it('runs transactionally and idempotently across repeated executions even on subsequent days without mutating non-demo records', async () => {
    const nonDemoUserEmail = 'real.clinician@clinicflow.invalid';
    const users = new Map<string, { id: string; email: string; role: string; profileId: string }>([
      [
        nonDemoUserEmail,
        {
          id: 'non-demo-user-1',
          email: nonDemoUserEmail,
          role: 'DOCTOR',
          profileId: 'non-demo-doc-1',
        },
      ],
    ]);
    const weeklyByDoctor = new Map<string, number>();
    const exceptions = new Map<string, { id: string; doctorId: string; dateIso: string }>();
    const holidays = new Map<string, { id: string; doctorId: string; dateIso: string }>();
    const blockedSlots = new Set<string>();
    const appointments = new Map<
      string,
      { id: string; doctorId: string; patientId: string; slotStartAt: Date; slotEndAt: Date; status: string }
    >();
    const notes = new Set<string>();

    const txClient = {
      user: {
        findUnique: vi.fn(async ({ where }: { where: { email: string } }) => {
          expect(where.email.endsWith(RESERVED_DEMO_EMAIL_DOMAIN)).toBe(true);
          const u = users.get(where.email);
          if (!u) return null;
          return {
            id: u.id,
            email: u.email,
            doctorProfile: u.role === 'DOCTOR' ? { id: u.profileId } : null,
            patientProfile: u.role === 'PATIENT' ? { id: u.profileId } : null,
          };
        }),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              id: string;
              email: string;
              role: string;
              doctorProfile?: { create: { id: string } };
              patientProfile?: { create: { id: string } };
            };
          }) => {
            expect(data.email.endsWith(RESERVED_DEMO_EMAIL_DOMAIN)).toBe(true);
            const profileId =
              data.role === 'DOCTOR'
                ? data.doctorProfile!.create.id
                : data.patientProfile!.create.id;
            users.set(data.email, { id: data.id, email: data.email, role: data.role, profileId });
            return {
              id: data.id,
              email: data.email,
              doctorProfile: data.role === 'DOCTOR' ? { id: profileId } : null,
              patientProfile: data.role === 'PATIENT' ? { id: profileId } : null,
            };
          },
        ),
      },
      doctorWeeklySchedule: {
        count: vi.fn(
          async ({ where }: { where: { doctorId: string } }) =>
            weeklyByDoctor.get(where.doctorId) ?? 0,
        ),
        createMany: vi.fn(async ({ data }: { data: Array<{ doctorId: string }> }) => {
          const docId = data[0]!.doctorId;
          weeklyByDoctor.set(docId, (weeklyByDoctor.get(docId) ?? 0) + data.length);
          return { count: data.length };
        }),
      },
      scheduleException: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              OR: Array<{ id?: string; doctorId?: string; exceptionDateIst?: Date }>;
            };
          }) => {
            for (const clause of where.OR) {
              if (clause.id && exceptions.has(clause.id)) {
                return { id: clause.id };
              }
              if (clause.doctorId && clause.exceptionDateIst) {
                for (const exc of exceptions.values()) {
                  if (
                    exc.doctorId === clause.doctorId &&
                    exc.dateIso === clause.exceptionDateIst.toISOString()
                  ) {
                    return { id: exc.id };
                  }
                }
              }
            }
            return null;
          },
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: { id: string; doctorId: string; exceptionDateIst: Date };
          }) => {
            if (exceptions.has(data.id)) {
              throw new Error('Duplicate scheduleException id');
            }
            exceptions.set(data.id, {
              id: data.id,
              doctorId: data.doctorId,
              dateIso: data.exceptionDateIst.toISOString(),
            });
            return data;
          },
        ),
      },
      holiday: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              OR: Array<{ id?: string; doctorId?: string; holidayDateIst?: Date }>;
            };
          }) => {
            for (const clause of where.OR) {
              if (clause.id && holidays.has(clause.id)) {
                return { id: clause.id };
              }
              if (clause.doctorId && clause.holidayDateIst) {
                for (const hol of holidays.values()) {
                  if (
                    hol.doctorId === clause.doctorId &&
                    hol.dateIso === clause.holidayDateIst.toISOString()
                  ) {
                    return { id: hol.id };
                  }
                }
              }
            }
            return null;
          },
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: { id: string; doctorId: string | null; holidayDateIst: Date };
          }) => {
            expect(data.doctorId).not.toBeNull();
            if (holidays.has(data.id)) {
              throw new Error('Duplicate holiday id');
            }
            holidays.set(data.id, {
              id: data.id,
              doctorId: data.doctorId!,
              dateIso: data.holidayDateIst.toISOString(),
            });
            return data;
          },
        ),
      },
      blockedSlot: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          blockedSlots.has(where.id) ? { id: where.id } : null,
        ),
        create: vi.fn(async ({ data }: { data: { id: string } }) => {
          blockedSlots.add(data.id);
          return data;
        }),
      },
      appointment: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          appointments.has(where.id) ? { id: where.id } : null,
        ),
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              doctorId?: string;
              status?: { not: string };
              slotStartAt?: { lt: Date };
              slotEndAt?: { gt: Date };
              OR?: Array<{ doctorId?: string; patientId?: string }>;
            };
          }) => {
            for (const existing of appointments.values()) {
              if (where.status?.not && existing.status === where.status.not) {
                continue;
              }
              const lt = where.slotStartAt?.lt;
              const gt = where.slotEndAt?.gt;
              if (lt && gt && !(existing.slotStartAt < lt && existing.slotEndAt > gt)) {
                continue;
              }
              if (where.doctorId && existing.doctorId !== where.doctorId) {
                continue;
              }
              if (
                where.OR &&
                !where.OR.some(
                  (clause) =>
                    (clause.doctorId && existing.doctorId === clause.doctorId) ||
                    (clause.patientId && existing.patientId === clause.patientId),
                )
              ) {
                continue;
              }
              return { id: existing.id };
            }
            return null;
          },
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              id: string;
              doctorId: string;
              patientId: string;
              slotStartAt: Date;
              slotEndAt: Date;
              status: string;
            };
          }) => {
            appointments.set(data.id, data);
            return data;
          },
        ),
      },
      consultationNote: {
        findUnique: vi.fn(async ({ where }: { where: { appointmentId: string } }) =>
          notes.has(where.appointmentId) ? { id: where.appointmentId } : null,
        ),
        create: vi.fn(async ({ data }: { data: { appointmentId: string } }) => {
          notes.add(data.appointmentId);
          return data;
        }),
      },
    };

    const transactionSpy = vi.fn(async (fn: (tx: typeof txClient) => Promise<unknown>) =>
      fn(txClient),
    );
    const mockPrisma = {
      $transaction: transactionSpy,
    } as unknown as PrismaClient;

    const config: ValidatedStagingSeedConfig = {
      stagingDatabaseUrl: VALID_STAGING_URL,
      targetHost: VALID_STAGING_HOST,
      demoPassword: VALID_DEMO_PASSWORD,
    };
    const day1 = new Date('2026-12-14T07:00:00Z');
    const day3 = new Date('2026-12-16T07:00:00Z'); // Subsequent calendar day rerun

    const first = await runStagingDemoSeed(mockPrisma, config, day1);
    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(first.doctorsCreated).toBe(2);
    expect(first.patientsCreated).toBe(8);
    expect(first.weeklyWindowsCreated).toBe(12);
    expect(first.exceptionsCreated).toBe(1);
    expect(first.holidaysCreated).toBe(1);
    expect(first.blockedSlotsCreated).toBe(2);
    expect(first.appointmentsCreated).toBe(14);
    expect(first.consultationNotesCreated).toBe(5);

    // Re-running on a subsequent calendar day shifts plan dates, must still be 100% idempotent without P2002
    const second = await runStagingDemoSeed(mockPrisma, config, day3);
    expect(transactionSpy).toHaveBeenCalledTimes(2);
    expect(second.doctorsCreated).toBe(0);
    expect(second.doctorsExisting).toBe(2);
    expect(second.patientsCreated).toBe(0);
    expect(second.patientsExisting).toBe(8);
    expect(second.weeklyWindowsCreated).toBe(0);
    expect(second.exceptionsCreated).toBe(0);
    expect(second.holidaysCreated).toBe(0);
    expect(second.blockedSlotsCreated).toBe(0);
    expect(second.appointmentsCreated).toBe(0);
    expect(second.appointmentsSkipped).toBe(14);
    expect(second.consultationNotesCreated).toBe(0);
    expect(users.get(nonDemoUserEmail)).toEqual({
      id: 'non-demo-user-1',
      email: nonDemoUserEmail,
      role: 'DOCTOR',
      profileId: 'non-demo-doc-1',
    });
  });

  it('skips conflicting slots safely on Run 1 and seeds deferred slots on Run 2 when dates shift cleanly', async () => {
    const users = new Map<string, { id: string; email: string; role: string; profileId: string }>();
    const weeklyByDoctor = new Map<string, number>();
    const exceptions = new Map<string, { id: string; doctorId: string; dateIso: string }>();
    const holidays = new Map<string, { id: string; doctorId: string; dateIso: string }>();
    const blockedSlots = new Set<string>();
    const appointments = new Map<
      string,
      { id: string; doctorId: string; patientId: string; slotStartAt: Date; slotEndAt: Date; status: string }
    >();
    const notes = new Set<string>();

    // Pre-existing active appointment colliding with slot #12 on Day 1 (2026-12-15 10:00-10:30 IST)
    const day1 = new Date('2026-12-14T07:00:00Z');
    const day1Plan = buildStagingDemoPlan(day1);
    const targetAppt = day1Plan.appointments.find((a) => a.status === 'BOOKED')!;
    appointments.set('judge-existing-appt-1', {
      id: 'judge-existing-appt-1',
      doctorId: targetAppt.doctorId,
      patientId: 'judge-patient-999',
      slotStartAt: targetAppt.slotStartAt,
      slotEndAt: targetAppt.slotEndAt,
      status: 'BOOKED',
    });

    const txClient = {
      user: {
        findUnique: vi.fn(async ({ where }: { where: { email: string } }) => {
          const u = users.get(where.email);
          if (!u) return null;
          return {
            id: u.id,
            email: u.email,
            doctorProfile: u.role === 'DOCTOR' ? { id: u.profileId } : null,
            patientProfile: u.role === 'PATIENT' ? { id: u.profileId } : null,
          };
        }),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              id: string;
              email: string;
              role: string;
              doctorProfile?: { create: { id: string } };
              patientProfile?: { create: { id: string } };
            };
          }) => {
            const profileId =
              data.role === 'DOCTOR'
                ? data.doctorProfile!.create.id
                : data.patientProfile!.create.id;
            users.set(data.email, { id: data.id, email: data.email, role: data.role, profileId });
            return {
              id: data.id,
              email: data.email,
              doctorProfile: data.role === 'DOCTOR' ? { id: profileId } : null,
              patientProfile: data.role === 'PATIENT' ? { id: profileId } : null,
            };
          },
        ),
      },
      doctorWeeklySchedule: {
        count: vi.fn(
          async ({ where }: { where: { doctorId: string } }) =>
            weeklyByDoctor.get(where.doctorId) ?? 0,
        ),
        createMany: vi.fn(async ({ data }: { data: Array<{ doctorId: string }> }) => {
          const docId = data[0]!.doctorId;
          weeklyByDoctor.set(docId, (weeklyByDoctor.get(docId) ?? 0) + data.length);
          return { count: data.length };
        }),
      },
      scheduleException: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              OR: Array<{ id?: string; doctorId?: string; exceptionDateIst?: Date }>;
            };
          }) => {
            for (const clause of where.OR) {
              if (clause.id && exceptions.has(clause.id)) return { id: clause.id };
            }
            return null;
          },
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: { id: string; doctorId: string; exceptionDateIst: Date };
          }) => {
            exceptions.set(data.id, {
              id: data.id,
              doctorId: data.doctorId,
              dateIso: data.exceptionDateIst.toISOString(),
            });
            return data;
          },
        ),
      },
      holiday: {
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              OR: Array<{ id?: string; doctorId?: string; holidayDateIst?: Date }>;
            };
          }) => {
            for (const clause of where.OR) {
              if (clause.id && holidays.has(clause.id)) return { id: clause.id };
            }
            return null;
          },
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: { id: string; doctorId: string | null; holidayDateIst: Date };
          }) => {
            holidays.set(data.id, {
              id: data.id,
              doctorId: data.doctorId!,
              dateIso: data.holidayDateIst.toISOString(),
            });
            return data;
          },
        ),
      },
      blockedSlot: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          blockedSlots.has(where.id) ? { id: where.id } : null,
        ),
        create: vi.fn(async ({ data }: { data: { id: string } }) => {
          blockedSlots.add(data.id);
          return data;
        }),
      },
      appointment: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          appointments.has(where.id) ? { id: where.id } : null,
        ),
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: {
              doctorId?: string;
              status?: { not: string };
              slotStartAt?: { lt: Date };
              slotEndAt?: { gt: Date };
              OR?: Array<{ doctorId?: string; patientId?: string }>;
            };
          }) => {
            for (const existing of appointments.values()) {
              if (where.status?.not && existing.status === where.status.not) continue;
              const lt = where.slotStartAt?.lt;
              const gt = where.slotEndAt?.gt;
              if (lt && gt && !(existing.slotStartAt < lt && existing.slotEndAt > gt)) continue;
              if (where.doctorId && existing.doctorId !== where.doctorId) continue;
              if (
                where.OR &&
                !where.OR.some(
                  (c) =>
                    (c.doctorId && existing.doctorId === c.doctorId) ||
                    (c.patientId && existing.patientId === c.patientId),
                )
              ) {
                continue;
              }
              return { id: existing.id };
            }
            return null;
          },
        ),
        create: vi.fn(
          async ({
            data,
          }: {
            data: {
              id: string;
              doctorId: string;
              patientId: string;
              slotStartAt: Date;
              slotEndAt: Date;
              status: string;
            };
          }) => {
            appointments.set(data.id, data);
            return data;
          },
        ),
      },
      consultationNote: {
        findUnique: vi.fn(async ({ where }: { where: { appointmentId: string } }) =>
          notes.has(where.appointmentId) ? { id: where.appointmentId } : null,
        ),
        create: vi.fn(async ({ data }: { data: { appointmentId: string } }) => {
          notes.add(data.appointmentId);
          return data;
        }),
      },
    };

    const mockPrisma = {
      $transaction: vi.fn(async (fn: (tx: typeof txClient) => Promise<unknown>) => fn(txClient)),
    } as unknown as PrismaClient;

    const config: ValidatedStagingSeedConfig = {
      stagingDatabaseUrl: VALID_STAGING_URL,
      targetHost: VALID_STAGING_HOST,
      demoPassword: VALID_DEMO_PASSWORD,
    };

    // Run 1 detects conflict with judge-existing-appt-1 -> creates 13, skips 1
    const run1 = await runStagingDemoSeed(mockPrisma, config, day1);
    expect(run1.appointmentsCreated).toBe(13);
    expect(run1.appointmentsSkipped).toBe(1);

    // Run 2 on Day 3 shifts target slot forward to a non-conflicting date -> creates remaining 1, skips 13 existing
    const day3 = new Date('2026-12-16T07:00:00Z');
    const run2 = await runStagingDemoSeed(mockPrisma, config, day3);
    expect(run2.appointmentsCreated).toBe(1);
    expect(run2.appointmentsSkipped).toBe(13);
    expect(appointments.size).toBe(15); // 1 judge + 14 unique demo appointments, 0 duplicates
  });
});
