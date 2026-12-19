import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { testServerEnv } from "../support/testEnv.mjs";

// Mercbot started as a production server (APP_ENV=production, D-87), as server.js builds it: it refuses to start
// without its session secret or with the development sign-in on, every answer carries the production security headers,
// and an internal failure says only "Internal server error.". These boot the real server, which reads its database as
// it starts, so the file runs on its own copy of TEST_DB_NAME (npm test, `jskit test --databases`). Without the
// single-user gate (seam S1), as a copy serving many people runs, since inject() skips the server the gate is on.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

let dataDir;
let production;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-production-start-"));
  production = Object.freeze(testServerEnv({
    APP_ENV: "production",
    NODE_ENV: "production",
    AUTH_LOCAL_SESSION_SECRET: "production-start-test-only-session-secret",
    // As resolveRuntimeEnv sets it in staging and production: nobody registers, so no confirmation links.
    AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
    DB_CLIENT: "pg",
    HOST: "127.0.0.1",
    PORT: "0",
    SERVER_SURFACE: "all",
    MERCBOT_DATA_DIR: dataDir,
    // JSKIT's runtime.storage (D-15, amended 2026-12-07): this test's server is one instance, so its own folder will do.
    JSKIT_STORAGE_DRIVER: "fs",
    JSKIT_STORAGE_FS_STAGING_OR_PRODUCTION_ACK: "true",
    JSKIT_STORAGE_FS_BASE_PATH: path.join(dataDir, "storage")
  }));
});

after(async () => {
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

test("a production server refuses to start without AUTH_LOCAL_SESSION_SECRET", async () => {
  const { AUTH_LOCAL_SESSION_SECRET: _secret, ...withoutSecret } = production;
  await assert.rejects(createServer({ runtimeEnv: withoutSecret, gate: false }), {
    message: "AUTH_LOCAL_SESSION_SECRET is required for local auth in staging and production."
  });
});

test("a production server refuses to start without JSKIT_STORAGE_DRIVER, as its storage would be one machine's folder", async () => {
  const { JSKIT_STORAGE_DRIVER: _driver, JSKIT_STORAGE_FS_STAGING_OR_PRODUCTION_ACK: _ack, ...withoutStorage } = production;
  await assert.rejects(createServer({ runtimeEnv: withoutStorage, gate: false }), {
    message: "JSKIT_STORAGE_DRIVER is not set. With APP_ENV=production, runtime.storage keeps uploads, profile pictures and " +
      "mobile live-update bundles in a folder on each machine, so a file one instance saved is missing on the others. " +
      "Set JSKIT_STORAGE_DRIVER=s3 with JSKIT_STORAGE_S3_BUCKET, JSKIT_STORAGE_S3_REGION, JSKIT_STORAGE_S3_ACCESS_KEY_ID and " +
      "JSKIT_STORAGE_S3_SECRET_ACCESS_KEY, or, when JSKIT_STORAGE_FS_BASE_PATH is a folder every instance shares or the app " +
      "runs as one instance only, set JSKIT_STORAGE_DRIVER=fs and JSKIT_STORAGE_FS_STAGING_OR_PRODUCTION_ACK=true."
  });
});

test("a production server refuses to start with the development sign-in turned on", async () => {
  await assert.rejects(
    createServer({ runtimeEnv: { ...production, AUTH_DEV_BYPASS_ENABLED: "true", AUTH_DEV_BYPASS_SECRET: "x".repeat(64) }, gate: false }),
    { message: "AUTH_DEV_BYPASS_ENABLED is for development only: remove it from staging and production." }
  );
});

/** The hash of the page's one inline script, its theme before the splash paints, as a content policy names it. */
async function startupScriptHash() {
  const page = await readFile(new URL("../../index.html", import.meta.url), "utf8");
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/gu)];
  assert.equal(scripts.length, 1, "index.html has one inline script");
  return `'sha256-${createHash("sha256").update(scripts[0][1]).digest("base64")}'`;
}

test("a production server's answers carry HSTS, nosniff, its referrer policy and an enforced content policy that runs only Mercbot's own scripts", async (context) => {
  const app = await createServer({ runtimeEnv: production, gate: false });
  context.after(() => app.close());
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${await startupScriptHash()}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'"
  ].join("; ");
  for (const url of ["/api/session", "/api/nothing-here", "/w/home/chat"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.equal(answer.headers["strict-transport-security"], "max-age=31536000", url);
    assert.equal(answer.headers["x-content-type-options"], "nosniff", url);
    assert.equal(answer.headers["referrer-policy"], "strict-origin-when-cross-origin", url);
    assert.equal(answer.headers["content-security-policy"], policy, url);
    assert.equal(answer.headers["content-security-policy-report-only"], undefined, url);
  }
  assert.equal((await app.inject({ method: "GET", url: "/api/session" })).headers["cache-control"], "no-store, no-cache, must-revalidate");
});

test("an internal failure in production answers \"Internal server error.\" and its reference, and nothing of what failed", async (context) => {
  // The server logs the failure whole, as it should; at fatal, the run's output doesn't show it.
  const app = await createServer({ runtimeEnv: { ...production, LOG_LEVEL: "fatal" }, gate: false });
  context.after(() => app.close());
  app.get("/api/test-only-failure", async () => {
    throw new Error("connect ECONNREFUSED 10.0.0.7:5432 at /srv/mercbot/packages/secret.js:12");
  });
  const answer = await app.inject({ method: "GET", url: "/api/test-only-failure" });
  assert.equal(answer.statusCode, 500);
  assert.equal(answer.json().error, "Internal server error.");
  assert.equal(answer.json().code, "internal_server_error");
  // Its reference (D-312), the one the log names with the real cause.
  assert.match(answer.json().details.ref, /^[A-HJKMNP-Z2-9]{4}$/u);
  assert.equal(answer.headers["x-mercbot-ref"], answer.json().details.ref);
  assert.doesNotMatch(answer.body, /ECONNREFUSED|10\.0\.0\.7|\/srv\/|secret\.js|stack/u);
});

// A browser takes its session and its CSRF token first (GET /api/session), as the sign-in page does, so each try under
// the limit reaches the password check and is refused as a wrong password. Each try names an email address of its own,
// so JSKIT's pause of one email address after five failures never answers first: the limit counts tries from a place.
const WRONG_PASSWORD = Object.freeze([401, { error: "Invalid email or password.", code: "auth.login.invalidCredentials", params: {} }]);

test("sign-in tries from one address past ten a minute are refused 429, and another address is not held up", async (context) => {
  const app = await createServer({ runtimeEnv: production, gate: false });
  context.after(() => app.close());
  // The limit's minute on a clock that stands still, so the eleventh is told the whole of it.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const session = await app.inject({ method: "GET", url: "/api/session" });
  const headers = {
    cookie: session.cookies.map(({ name, value }) => `${name}=${value}`).join("; "),
    "csrf-token": session.json().csrfToken
  };
  let tries = 0;
  const signIn = (remoteAddress) => app.inject({
    method: "POST",
    url: "/api/login",
    remoteAddress,
    headers,
    payload: { email: `nobody-${(tries += 1)}@example.com`, password: "not-the-password" }
  });
  const underLimit = (answer) => [answer.statusCode, answer.json()];
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    assert.deepEqual(underLimit(await signIn("203.0.113.5")), WRONG_PASSWORD, `attempt ${attempt}`);
  }
  assert.deepEqual(underLimit(await signIn("203.0.113.5")), [429, { error: "Too many requests. Try again in 60 seconds.", code: "kernel.http.rateLimited", params: { count: 60 } }], "the eleventh");
  assert.deepEqual(underLimit(await signIn("203.0.113.6")), WRONG_PASSWORD, "another address");
});
