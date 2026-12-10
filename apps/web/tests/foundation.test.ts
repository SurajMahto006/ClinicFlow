import { describe, expect, it, vi } from 'vitest';
import { CSRF_HEADER_NAME } from '@clinicflow/shared';
import { parseWebEnv } from '../src/config/env.js';
import { ApiClientError, apiRequest } from '../src/lib/apiClient.js';

describe('web environment configuration', () => {
  it('parses valid VITE_API_BASE_URL and strips trailing slash', () => {
    const config = parseWebEnv({ VITE_API_BASE_URL: 'https://api.clinicflow.example.com/' });
    expect(config.VITE_API_BASE_URL).toBe('https://api.clinicflow.example.com');
  });

  it('uses safe localhost default when VITE_API_BASE_URL is omitted and allows empty string for same-origin rewrites', () => {
    const defaultConfig = parseWebEnv({});
    expect(defaultConfig.VITE_API_BASE_URL).toBe('http://localhost:4000');

    const sameOriginConfig = parseWebEnv({ VITE_API_BASE_URL: '' });
    expect(sameOriginConfig.VITE_API_BASE_URL).toBe('');
  });

  it('rejects invalid URL values', () => {
    expect(() => parseWebEnv({ VITE_API_BASE_URL: 'not-a-valid-url' })).toThrow(
      /VITE_API_BASE_URL/,
    );
  });
});

describe('apiClient foundation', () => {
  it('returns parsed JSON payload on 200 OK', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'ok',
          service: 'clinicflow-api',
          timestamp: '2026-12-10T00:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const data = await apiRequest<{ status: string }>('/health', {
      baseUrl: 'http://localhost:4000',
    });

    expect(data.status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:4000/health',
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    );
    vi.unstubAllGlobals();
  });

  it('forwards X-CSRF-Token header from cf_csrf cookie on unsafe HTTP methods', async () => {
    vi.stubGlobal('document', { cookie: 'other=1; cf_csrf=csrf-abc-123' });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'logged_out' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/v1/auth/logout', {
      method: 'POST',
      baseUrl: 'http://localhost:4000',
    });

    const callOptions = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((callOptions.headers as Record<string, string>)[CSRF_HEADER_NAME]).toBe(
      'csrf-abc-123',
    );
    vi.unstubAllGlobals();
  });

  it('maps structured API error envelopes into ApiClientError', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'NOT_FOUND',
            message: 'Missing route',
            requestId: 'req-123',
          },
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      apiRequest('/api/v1/missing', { baseUrl: 'http://localhost:4000' }),
    ).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 404,
      code: 'NOT_FOUND',
      message: 'Missing route',
      requestId: 'req-123',
    } satisfies Partial<ApiClientError>);

    vi.unstubAllGlobals();
  });
});
