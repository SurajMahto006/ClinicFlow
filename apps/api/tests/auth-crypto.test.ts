import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { signAccessToken, verifyAccessToken } from '../src/lib/jwt.js';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import {
  constantTimeEqual,
  generateOpaqueToken,
  hashOpaqueToken,
} from '../src/lib/tokens.js';

const jwtConfig = {
  JWT_SIGNING_SECRET: 'unit-test-jwt-secret-at-least-32-chars',
  JWT_ISSUER: 'clinicflow-api',
  JWT_AUDIENCE: 'clinicflow-web',
  JWT_ACCESS_TTL_SECONDS: 900,
};

describe('Argon2id password hashing', () => {
  it('hashes with argon2id and verifies matching/non-matching passwords', async () => {
    const hash = await hashPassword('ClinicFlowTestPass!2026');
    expect(hash.startsWith('$argon2id$')).toBe(true);

    expect(await verifyPassword(hash, 'ClinicFlowTestPass!2026')).toBe(true);
    expect(await verifyPassword(hash, 'WrongPassword!2026')).toBe(false);
    expect(await verifyPassword('not-a-valid-hash', 'anything')).toBe(false);
  });
});

describe('jose JWT signing and verification', () => {
  it('signs and verifies valid access tokens', async () => {
    const token = await signAccessToken(
      {
        userId: '11111111-1111-1111-1111-111111111111',
        role: 'PATIENT',
        sessionFamilyId: '22222222-2222-2222-2222-222222222222',
      },
      jwtConfig,
    );

    const claims = await verifyAccessToken(token, jwtConfig);
    expect(claims.userId).toBe('11111111-1111-1111-1111-111111111111');
    expect(claims.role).toBe('PATIENT');
    expect(claims.sessionFamilyId).toBe('22222222-2222-2222-2222-222222222222');
    expect(claims.jti).toBeTruthy();
  });

  it('rejects tokens signed with wrong secret, wrong audience, or invalid role', async () => {
    const token = await signAccessToken(
      {
        userId: '11111111-1111-1111-1111-111111111111',
        role: 'PATIENT',
        sessionFamilyId: '22222222-2222-2222-2222-222222222222',
      },
      jwtConfig,
    );

    await expect(
      verifyAccessToken(token, {
        ...jwtConfig,
        JWT_SIGNING_SECRET: 'different-secret-key-at-least-32-chars!',
      }),
    ).rejects.toThrow();

    await expect(
      verifyAccessToken(token, {
        ...jwtConfig,
        JWT_AUDIENCE: 'wrong-audience',
      }),
    ).rejects.toThrow();

    const forgedRoleToken = await new SignJWT({
      role: 'SUPER_ADMIN',
      sid: '22222222-2222-2222-2222-222222222222',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('11111111-1111-1111-1111-111111111111')
      .setIssuer(jwtConfig.JWT_ISSUER)
      .setAudience(jwtConfig.JWT_AUDIENCE)
      .setJti('jti-1')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode(jwtConfig.JWT_SIGNING_SECRET));

    await expect(verifyAccessToken(forgedRoleToken, jwtConfig)).rejects.toThrow();
  });
});

describe('opaque token hashing and constant-time comparison', () => {
  it('produces deterministic 64-char SHA-256 hex digests', () => {
    const raw = generateOpaqueToken();
    const hash1 = hashOpaqueToken(raw);
    const hash2 = hashOpaqueToken(raw);

    expect(hash1).toHaveLength(64);
    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(raw);
  });

  it('compares tokens safely in constant time', () => {
    expect(constantTimeEqual('abc123', 'abc123')).toBe(true);
    expect(constantTimeEqual('abc123', 'abc124')).toBe(false);
    expect(constantTimeEqual('abc123', 'short')).toBe(false);
  });
});
