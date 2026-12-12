// The client tests reach only this machine and the test database, as every `jskit test` process does: JSKIT's test
// network guard refuses any other host, naming it, before a name is looked up. Vitest runs its files in workers jskit
// test doesn't start, so they install it here (vite.config.mjs's test.setupFiles).
import { installNetworkGuard } from "@jskit-ai/jskit-catalog/network-guard";

installNetworkGuard({ command: "vitest" });
