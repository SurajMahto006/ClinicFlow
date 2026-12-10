import argon2, { type HashOptions } from 'argon2';

const ARGON2ID_OPTIONS: HashOptions & { raw?: false } = {
  type: argon2.argon2id as 0 | 1 | 2,
  memoryCost: 19_456, // 19 MiB (OWASP recommended baseline)
  timeCost: 2,
  parallelism: 1,
  raw: false,
};

let cachedDummyHash: string | null = null;

export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2.hash(plainPassword, ARGON2ID_OPTIONS);
}

export async function verifyPassword(
  storedHash: string,
  plainPassword: string,
): Promise<boolean> {
  try {
    return await argon2.verify(storedHash, plainPassword);
  } catch {
    return false;
  }
}

/**
 * Executes an Argon2id verification against a dummy hash when an email lookup
 * misses, reducing timing differences between unknown and known accounts.
 */
export async function verifyDummyPassword(plainPassword: string): Promise<void> {
  if (!cachedDummyHash) {
    cachedDummyHash = await hashPassword('clinicflow-dummy-timing-guard');
  }
  await verifyPassword(cachedDummyHash, plainPassword);
}
