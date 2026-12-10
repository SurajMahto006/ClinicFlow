import { loadConfig } from '../config/env.js';
import { createPrismaClient, disconnectDatabase } from '../db/prisma.js';
import {
  createClinicHoliday,
  deleteClinicHolidayByDate,
} from '../modules/scheduling/clinicHoliday.service.js';

function readArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index + 1 >= process.argv.length) {
    return undefined;
  }
  return process.argv[index + 1];
}

async function main(): Promise<void> {
  const action = process.argv[2];
  if (action !== 'add' && action !== 'remove') {
    throw new Error('Usage: manageClinicHoliday <add|remove> --date YYYY-MM-DD [--reason "..."]');
  }

  const holidayDateIst = readArg('--date') ?? process.env.CLINIC_HOLIDAY_DATE;
  if (!holidayDateIst) {
    throw new Error('--date YYYY-MM-DD is required');
  }
  const reason = readArg('--reason') ?? process.env.CLINIC_HOLIDAY_REASON;

  const config = loadConfig();
  const prisma = createPrismaClient(config.DATABASE_URL);

  try {
    if (action === 'add') {
      const holiday = await createClinicHoliday(prisma, {
        holidayDateIst,
        ...(reason ? { reason } : {}),
      });
      console.log(JSON.stringify({ status: 'created', holiday }));
    } else {
      await deleteClinicHolidayByDate(prisma, holidayDateIst);
      console.log(JSON.stringify({ status: 'deleted', holidayDateIst }));
    }
  } finally {
    await disconnectDatabase(prisma);
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'Clinic holiday operation failed';
  console.error(message);
  process.exit(1);
});
