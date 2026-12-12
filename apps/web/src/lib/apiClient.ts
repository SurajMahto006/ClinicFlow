import {
  apiErrorEnvelopeSchema,
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  type HealthResponse,
} from '@clinicflow/shared';
import { webConfig } from '../config/env';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;
  public readonly requestId?: string;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
  }) {
    super(options.message);
    this.name = 'ApiClientError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  baseUrl?: string;
  skipRefresh?: boolean;
}

const UNSAFE_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const NO_REFRESH_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/refresh',
  '/api/v1/auth/csrf',
]);

let inFlightRefreshPromise: Promise<boolean> | null = null;
let inFlightCsrfPromise: Promise<string | undefined> | null = null;
let sessionExpiredListener: (() => void) | null = null;

export function registerSessionExpiredListener(listener: (() => void) | null): void {
  sessionExpiredListener = listener;
}

export function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined' || !document.cookie) {
    return undefined;
  }
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length);
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return undefined;
}

async function ensureCsrfToken(baseUrl: string, signal?: AbortSignal): Promise<string | undefined> {
  const existing = readCookie(CSRF_COOKIE_NAME);
  if (existing) {
    return existing;
  }

  if (!inFlightCsrfPromise) {
    inFlightCsrfPromise = (async () => {
      try {
        const res = await fetch(`${baseUrl}/api/v1/auth/csrf`, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
          signal,
        });
        const cookieAfterFetch = readCookie(CSRF_COOKIE_NAME);
        if (cookieAfterFetch) {
          return cookieAfterFetch;
        }
        if (res.ok) {
          const payload = (await res.json()) as { csrfToken?: string };
          return payload.csrfToken;
        }
        return undefined;
      } catch {
        return undefined;
      } finally {
        inFlightCsrfPromise = null;
      }
    })();
  }

  return inFlightCsrfPromise;
}

async function refreshSessionSingleFlight(baseUrl: string): Promise<boolean> {
  if (!inFlightRefreshPromise) {
    inFlightRefreshPromise = (async () => {
      try {
        const csrfToken = await ensureCsrfToken(baseUrl);
        const response = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            Accept: 'application/json',
            ...(csrfToken ? { [CSRF_HEADER_NAME]: csrfToken } : {}),
          },
        });
        return response.ok;
      } catch {
        return false;
      } finally {
        inFlightRefreshPromise = null;
      }
    })();
  }

  return inFlightRefreshPromise;
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  let parsedError: ReturnType<typeof apiErrorEnvelopeSchema.safeParse> | undefined;
  try {
    const json: unknown = await response.json();
    parsedError = apiErrorEnvelopeSchema.safeParse(json);
  } catch {
    parsedError = undefined;
  }

  if (parsedError?.success) {
    return new ApiClientError({
      status: response.status,
      code: parsedError.data.error.code,
      message: parsedError.data.error.message,
      details: parsedError.data.error.details,
      requestId: parsedError.data.error.requestId,
    });
  }

  return new ApiClientError({
    status: response.status,
    code: 'HTTP_ERROR',
    message: `Request failed with status ${response.status}`,
  });
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const baseUrl = options.baseUrl ?? webConfig.VITE_API_BASE_URL;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const method = options.method ?? 'GET';

  const execute = async (): Promise<Response> => {
    const csrfToken = UNSAFE_HTTP_METHODS.has(method)
      ? await ensureCsrfToken(baseUrl, options.signal)
      : undefined;

    return fetch(`${baseUrl}${normalizedPath}`, {
      method,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(csrfToken ? { [CSRF_HEADER_NAME]: csrfToken } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  };

  let response = await execute();

  if (
    response.status === 401 &&
    !options.skipRefresh &&
    !NO_REFRESH_PATHS.has(normalizedPath)
  ) {
    const refreshed = await refreshSessionSingleFlight(baseUrl);
    if (refreshed) {
      response = await execute();
    } else {
      sessionExpiredListener?.();
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

export function fetchApiHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/health', { signal, skipRefresh: true });
}
