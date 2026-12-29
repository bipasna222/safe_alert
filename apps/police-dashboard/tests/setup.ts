import * as matchers from '@testing-library/jest-dom/matchers';
import { cleanup } from '@testing-library/react';
import { afterEach, expect, vi } from 'vitest';

// jest-dom is hoisted to the repo root while vitest lives in this workspace, so register the
// matchers directly rather than through '@testing-library/jest-dom/vitest'.
expect.extend(matchers);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Leaflet measures the DOM; jsdom has no layout, so give it something harmless.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
}
