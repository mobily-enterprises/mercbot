import { defineConfig } from "@playwright/test";
import { browserTestConfig } from "@jskit-ai/jskit-catalog/browser-tests";

// The browser suite (tests/e2e) on JSKIT's browser test harness: the production frontend, built once while its
// sources are unchanged, and a Test Preview for each worker (tests/support/start-test-app.mjs), each with its own
// port, database with the fixtures made, data folder and stand-ins, which the prepare module gives it
// (tests/support/browserTestServers.mjs), signed in once as the copy's one person (tests/support/browserTestSignIn.mjs).
// A local run (`npm run test:e2e`) starts them itself, as many as half the machine's test budget allows; Vibe64's
// managed run (`vibe64-helper playwright --target test-app`) has the Stack's `test-app` target start them, with
// `jskit browser-test-server {host} {port} {workers}`, and gives each worker its own and its signed-in state.
//
// Bounds for what is clearly broken, a hang, not for slowness: JSKIT's own (browserTestConfig()), as the node suites take
// JSKIT's: a test has 30 s, past which the run fails naming it, and a test whose measured work needs longer has its
// exception, with its measurement and reason, in test-time-bounds.json (idle-cpu.spec.ts's real-time windows,
// drive-storage's two moves through rclone and chats-first-run's new home, 12 Dec); the whole run 80 worker-minutes,
// never under 20 minutes (about 5.8 minutes of tests on eight workers, 17.5 on one, on Vibe64's test host, 2 Dec).

const harness = browserTestConfig({
  testDir: "./tests/e2e",
  server: "node tests/support/start-test-app.mjs",
  prepare: "tests/support/browserTestServers.mjs",
  signIn: "tests/support/browserTestSignIn.mjs",
  health: "/api/health"
});

export default defineConfig({
  ...harness,
  // Every run lists its ten slowest files, beside JSKIT's ten slowest tests.
  reportSlowTests: { max: 10, threshold: 0 }
});
