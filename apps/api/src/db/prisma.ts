import { PrismaClient } from '@prisma/client';

const DEFAULT_READINESS_TIMEOUT_MS = 2_000;

export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });
}

export async function checkDatabaseConnection(
  prisma: PrismaClient,
  timeoutMs = DEFAULT_READINESS_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const queryPromise = prisma.$queryRaw`SELECT 1`;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Database readiness check timed out'));
      }, timeoutMs);
    });

    await Promise.race([queryPromise, timeoutPromise]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function disconnectDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$disconnect();
}
