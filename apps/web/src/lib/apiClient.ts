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
  public readonly requestId?: string;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    requestId?: string;
  }) {
    super(options.message);
    this.name = 'ApiClientError';
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  baseUrl?: string;
}

const UNSAFE_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function readCookie(name: string): string | undefined {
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

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const baseUrl = options.baseUrl ?? webConfig.VITE_API_BASE_URL;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const method = options.method ?? 'GET';
  const csrfToken = UNSAFE_HTTP_METHODS.has(method)
    ? readCookie(CSRF_COOKIE_NAME)
    : undefined;

  const response = await fetch(`${baseUrl}${normalizedPath}`, {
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

  if (!response.ok) {
    let parsedError: ReturnType<typeof apiErrorEnvelopeSchema.safeParse> | undefined;
    try {
      const json: unknown = await response.json();
      parsedError = apiErrorEnvelopeSchema.safeParse(json);
    } catch {
      parsedError = undefined;
    }

    if (parsedError?.success) {
      throw new ApiClientError({
        status: response.status,
        code: parsedError.data.error.code,
        message: parsedError.data.error.message,
        requestId: parsedError.data.error.requestId,
      });
    }

    throw new ApiClientError({
      status: response.status,
      code: 'HTTP_ERROR',
      message: `Request failed with status ${response.status}`,
    });
  }

  return (await response.json()) as T;
}

export function fetchApiHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/health', { signal });
}
