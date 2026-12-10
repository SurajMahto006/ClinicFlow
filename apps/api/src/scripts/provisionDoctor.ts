import { loadConfig } from '../config/env.js';
import { createPrismaClient, disconnectDatabase } from '../db/prisma.js';
import { provisionDoctor } from '../modules/doctors/doctorProvisioning.service.js';

function readArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index + 1 >= process.argv.length) {
    return undefined;
  }
  return process.argv[index + 1];
}

async function main(): Promise<void> {
  const config = loadConfig();
  const prisma = createPrismaClient(config.DATABASE_URL);

  const fullName = readArg('--name') ?? process.env.DOCTOR_FULL_NAME;
  const email = readArg('--email') ?? process.env.DOCTOR_EMAIL;
  const password = readArg('--password') ?? process.env.DOCTOR_INITIAL_PASSWORD;
  const specialization = readArg('--specialization') ?? process.env.DOCTOR_SPECIALIZATION;
  const qualifications = readArg('--qualifications') ?? process.env.DOCTOR_QUALIFICATIONS;

  try {
    const result = await provisionDoctor(prisma, {
      fullName,
      email,
      password,
      specialization,
      ...(qualifications ? { qualifications } : {}),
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

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Doctor provisioning failed';
  console.error(message);
  process.exit(1);
});
