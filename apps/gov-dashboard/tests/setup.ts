import * as matchers from '@testing-library/jest-dom/matchers';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, expect, vi } from 'vitest';

// jest-dom is hoisted to the repo root while vitest lives in this workspace, so register the
// matchers directly rather than through '@testing-library/jest-dom/vitest'.
expect.extend(matchers);

// CI runners are several times slower than a laptop, and the first render pulls in Leaflet and
// the whole app; Testing Library's default 1 s wait for findBy*/waitFor is too tight there.
configure({ asyncUtilTimeout: process.env.CI ? 10_000 : 3_000 });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// Leaflet measures the DOM; jsdom has no layout, so give it something harmless.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
}
