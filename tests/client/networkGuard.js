// The client tests reach only this machine and the test database, as every `jskit test` process does: JSKIT's test
// network guard (@jskit-ai/jskit-catalog's scripts/testing/network-guard.mjs, which its package doesn't export, so it is
// found beside the test budget it does export) refuses any other host, naming it, before a name is looked up. Vitest
// runs its files in workers jskit test doesn't start, so they install it here (vite.config.mjs's test.setupFiles).
const guard = await import(new URL("./network-guard.mjs", import.meta.resolve("@jskit-ai/jskit-catalog/test-budget")).href);

guard.installNetworkGuard({ command: "vitest" });
