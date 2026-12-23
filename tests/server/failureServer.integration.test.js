import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { createServer } from "../../server.js";
import { failureServer } from "../support/failureServer.mjs";
import { checkCopyEnv } from "../support/templateCheck.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The small server the failure-reference tests use (tests/support/failureServer.mjs) answers as JSKIT's own error
// handler does: on a real server, each kind of failure it covers (an unexpected error, a deliberate 5xx, a refusal, an
// operation not offered) gets the same status, body and reference header from both. A change in JSKIT's answers fails
// here, not silently in the tests that use the helper.

const FAILURES = Object.freeze({
  "/api/test-failure/unexpected": () => new Error("connect ECONNREFUSED 10.0.0.7:5432"),
  "/api/test-failure/deliberate": () => Object.assign(new Error("The computer didn't start."), { status: 503, code: "computer_open_failed" }),
  "/api/test-failure/refused": () => Object.assign(new Error("That note isn't here."), { status: 404, code: "note_not_found" }),
  "/api/test-failure/not-offered": () => new AppError(501, "Not offered here.", { code: "not_offered" })
});

/** Each failing route on `app`, throwing its failure. */
function addFailures(app) {
  for (const [url, failure] of Object.entries(FAILURES)) {
    app.get(url, async () => {
      throw failure();
    });
  }
}

/** What `app` answered `url`: its status, its body with the reference's value left out, and whether it had one. */
async function answerOf(app, url) {
  const answer = await app.inject({ method: "GET", url });
  const body = answer.json();
  const ref = body.details?.ref;
  if (ref) body.details = { ...body.details, ref: "REF" };
  return { status: answer.statusCode, body, header: answer.headers["x-mercbot-ref"] === ref ? Boolean(ref) : "differs from the body's" };
}

let real;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-failure-server-"));
  const runtimeEnv = await checkCopyEnv({
    ...testServerEnv(),
    AUTH_LOCAL_SESSION_SECRET: "failure-server-test-only-secret",
    NODE_ENV: "test",
    APP_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "0",
    // The real server logs each failure whole; at fatal, the run's output doesn't show it.
    LOG_LEVEL: "fatal"
  }, { database: process.env.DB_NAME, dataDir: dir });
  real = await createServer({ runtimeEnv, gate: false });
  addFailures(real);
});

after(async () => {
  await real?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

for (const url of Object.keys(FAILURES)) {
  test(`the failure server answers ${url.split("/").at(-1)} as a real server does`, async (context) => {
    const { app } = failureServer(context);
    addFailures(app);
    assert.deepEqual(await answerOf(app, url), await answerOf(real, url));
  });
}
