import { PrismaClient } from '@prisma/client';

const DEFAULT_READINESS_TIMEOUT_MS = 5_000;

export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
    transactionOptions: {
      maxWait: 10_000,
      timeout: 30_000,
    },
  });
}

export async function checkDatabaseConnection(
  prisma: PrismaClient,
  timeoutMs = DEFAULT_READINESS_TIMEOUT_MS,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const queryPromise = prisma.$queryRaw`SELECT 1`;
  // Prevent late driver rejections from surfacing as unhandled rejections if timeout wins the race
  void queryPromise.catch(() => undefined);

  try {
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
