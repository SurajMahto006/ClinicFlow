import type { CookieOptions, Response } from 'express';
import { CSRF_COOKIE_NAME } from '@clinicflow/shared';
import type { AppConfig } from '../config/env.js';

export const ACCESS_COOKIE_NAME = 'cf_access';
export const REFRESH_COOKIE_NAME = 'cf_refresh';

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  const parsed: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!name) {
      continue;
    }
    try {
      parsed[name] = decodeURIComponent(rawValue);
    } catch {
      parsed[name] = rawValue;
    }
  }
  return parsed;
}

function baseCookieOptions(
  config: Pick<AppConfig, 'COOKIE_SECURE' | 'COOKIE_DOMAIN'>,
): CookieOptions {
  return {
    secure: config.COOKIE_SECURE,
    sameSite: 'lax',
    ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {}),
  };
}

export function setCsrfCookie(
  res: Response,
  config: Pick<AppConfig, 'COOKIE_SECURE' | 'COOKIE_DOMAIN'>,
  csrfToken: string,
): void {
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    ...baseCookieOptions(config),
    httpOnly: false,
    path: '/',
  });
}

export function setAuthCookies(
  res: Response,
  config: Pick<
    AppConfig,
    | 'COOKIE_SECURE'
    | 'COOKIE_DOMAIN'
    | 'JWT_ACCESS_TTL_SECONDS'
    | 'JWT_REFRESH_TTL_SECONDS'
  >,
  tokens: {
    accessToken: string;
    refreshToken: string;
    csrfToken: string;
  },
): void {
  const shared = baseCookieOptions(config);

  res.cookie(ACCESS_COOKIE_NAME, tokens.accessToken, {
    ...shared,
    httpOnly: true,
    path: '/api',
    maxAge: config.JWT_ACCESS_TTL_SECONDS * 1_000,
  });

  res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
    ...shared,
    httpOnly: true,
    path: '/api/v1/auth',
    maxAge: config.JWT_REFRESH_TTL_SECONDS * 1_000,
  });

  setCsrfCookie(res, config, tokens.csrfToken);
}

export function clearAuthCookies(
  res: Response,
  config: Pick<AppConfig, 'COOKIE_SECURE' | 'COOKIE_DOMAIN'>,
): void {
  const shared = baseCookieOptions(config);

  res.clearCookie(ACCESS_COOKIE_NAME, { ...shared, httpOnly: true, path: '/api' });
  res.clearCookie(REFRESH_COOKIE_NAME, {
    ...shared,
    httpOnly: true,
    path: '/api/v1/auth',
  });
  res.clearCookie(CSRF_COOKIE_NAME, { ...shared, httpOnly: false, path: '/' });
}
