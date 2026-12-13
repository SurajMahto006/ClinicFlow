import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { createPrismaClient, disconnectDatabase } from '../db/prisma.js';
import { AppError } from '../lib/errors.js';
import {
  provisionDoctor,
  provisionDoctorSchema,
} from '../modules/doctors/doctorProvisioning.service.js';

function readArg(flag: string, argv: string[] = process.argv): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1 || index + 1 >= argv.length) {
    return undefined;
  }
  const value = argv[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

export function extractProvisionDoctorInput(
  argv: string[] = process.argv,
  env: Record<string, string | undefined> = process.env,
): {
  fullName: string | undefined;
  email: string | undefined;
  password: string | undefined;
  specialization: string | undefined;
  qualifications: string | undefined;
} {
  return {
    fullName: readArg('--name', argv) ?? env.DOCTOR_FULL_NAME,
    email: readArg('--email', argv) ?? env.DOCTOR_EMAIL,
    password: readArg('--password', argv) ?? env.DOCTOR_INITIAL_PASSWORD,
    specialization: readArg('--specialization', argv) ?? env.DOCTOR_SPECIALIZATION,
    qualifications: readArg('--qualifications', argv) ?? env.DOCTOR_QUALIFICATIONS,
  };
}

export function validateProvisionCliInput(rawInput: unknown):
  | { ok: true }
  | { ok: false; message: string } {
  const parsed = provisionDoctorSchema.safeParse(rawInput);
  if (parsed.success) {
    return { ok: true };
  }

  const lines = parsed.error.issues.map((issue) => {
    const field = issue.path.join('.') || 'input';
    return `- ${field}: ${issue.message}`;
  });
  return {
    ok: false,
    message: [
      'Invalid doctor provisioning input:',
      ...lines,
      'Usage: provisionDoctor --name "<Full Name>" --email "<email>" --password "<min 10 chars>" --specialization "<Specialty>" [--qualifications "<Degrees>"]',
    ].join('\n'),
  };
}

export function formatProvisionDoctorError(error: unknown): string {
  if (error instanceof AppError) {
    const details = error.details ? Object.entries(error.details) : [];
    if (details.length > 0) {
      const formattedDetails = details.map(([field, reason]) => `- ${field}: ${String(reason)}`);
      return [error.message, ...formattedDetails].join('\n');
    }
    return error.message;
  }
  return error instanceof Error ? error.message : 'Doctor provisioning failed';
}

async function main(): Promise<void> {
  const input = extractProvisionDoctorInput();
  const validation = validateProvisionCliInput({
    fullName: input.fullName,
    email: input.email,
    password: input.password,
    specialization: input.specialization,
    ...(input.qualifications ? { qualifications: input.qualifications } : {}),
  });

  if (!validation.ok) {
    console.error(validation.message);
    process.exit(1);
    return;
  }

  const config = loadConfig();
  const prisma = createPrismaClient(config.DATABASE_URL);

  try {
    const result = await provisionDoctor(prisma, {
      fullName: input.fullName,
      email: input.email,
      password: input.password,
      specialization: input.specialization,
      ...(input.qualifications ? { qualifications: input.qualifications } : {}),
    });

    // Print only safe non-secret identifiers
    console.log(
      JSON.stringify({
        status: 'provisioned',
        userId: result.userId,
        doctorProfileId: result.doctorProfile.id,
        email: result.email,
        specialization: result.doctorProfile.specialization,
      }),
    );
  } finally {
    await disconnectDatabase(prisma);
  }
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return resolve(entry) === fileURLToPath(import.meta.url);
}

if (isExecutedDirectly()) {
  main().catch((error: unknown) => {
    console.error(formatProvisionDoctorError(error));
    process.exit(1);
  });
}
