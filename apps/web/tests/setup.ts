import * as matchers from '@testing-library/jest-dom/matchers';
import type {} from '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, expect, vi } from 'vitest';

expect.extend(matchers);
configure({ asyncUtilTimeout: 3000 });

// Bridge jsdom's AbortSignal with Node's undici Request used by React Router v7 in tests.
if (typeof window !== 'undefined' && typeof globalThis.Request !== 'undefined') {
  const OriginalRequest = globalThis.Request;
  class CompatibleRequest extends OriginalRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      if (init?.signal) {
        try {
          super(input, init);
          return;
        } catch {
          const rest: RequestInit = { ...init };
          delete rest.signal;
          super(input, rest);
          return;
        }
      }
      super(input, init);
    }
  }
  globalThis.Request = CompatibleRequest as unknown as typeof Request;
  window.Request = CompatibleRequest as unknown as typeof Request;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
