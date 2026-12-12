import { beforeEach, vi } from "vitest";

// A global a whole file stands in (the page's window, the browser's EventSource): stubbed at once, for what the file
// imports after it, and again before each test, since Vitest restores every stubbed global before each test
// (`unstubGlobals` in vite.config.mjs). The same `value` each time, so what the file's modules kept of it stays the
// page's own.

/**
 * @param {string} name
 * @param {unknown} value
 */
export function stubGlobalForFile(name, value) {
  vi.stubGlobal(name, value);
  beforeEach(() => {
    vi.stubGlobal(name, value);
  });
}
