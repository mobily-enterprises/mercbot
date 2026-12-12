import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { createServerWith } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The call options many server tests hand a route or service for a fake request (tests/support/requestContextOptions.mjs)
// stand for what JSKIT's context contributors give a real route (`request.callOptions()`): on a real server, for each
// case the helper covers (nobody signed in, a person outside a home, a person in their home), the helper's options for
// the same person, home, membership and permissions hold the same scope as the real ones. A change in JSKIT's shape
// fails here, not silently in every test that uses the helper.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

/** What a route's call options scope it to: its person, their permissions, the home, their membership and visibility. */
const scopeOf = ({ context }) => ({
  actor: context.actor?.id === undefined ? undefined : String(context.actor.id),
  permissions: context.permissions,
  workspace: context.workspace?.id === undefined ? undefined : String(context.workspace.id),
  membership: context.membership,
  visibilityContext: context.visibilityContext
});

let app;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-call-options-"));
  // A route of each kind, answering its real call options' scope and the helper's for the same request.
  const Probe = defineProvider({
    id: "test.call-options",
    requires: { http: "runtime.http" },
    setup: ({ http }) => {
      const answer = async (request, reply) => {
        const real = await request.callOptions();
        const { actor, workspace, membership, permissions } = real.context;
        const helper = requestContextOptions({ user: actor, workspace, membership, permissions });
        reply.send({ real: scopeOf(real), helper: scopeOf(helper) });
      };
      http.router.register("GET", "/api/test-call-options/anyone", { auth: "public" }, answer);
      http.router.register("GET", "/api/test-call-options/me", { auth: "required", visibility: checkRouteVisibility("user") }, answer);
      http.router.register("GET", "/api/w/:workspaceSlug/test-call-options", {
        auth: "required", contextPolicy: "required", visibility: checkRouteVisibility("workspace_user")
      }, answer);
    }
  });
  const runtimeEnv = await checkCopyEnv({
    ...testServerEnv(),
    AUTH_LOCAL_SESSION_SECRET: "call-options-test-only-secret",
    NODE_ENV: "test",
    APP_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "0"
  }, { database: process.env.DB_NAME, dataDir: dir });
  app = await createServerWith({ runtimeEnv, providers: [Probe] });
});

after(async () => {
  await app?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** The real and the helper's scope a route answered, after checking it answered 200. */
async function scopes(request, url) {
  const answered = await request("GET", url);
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  return answered.body;
}

test("for nobody signed in, the helper's call options hold the scope a real public route gets", async () => {
  const { real, helper } = await scopes(browser(app), "/api/test-call-options/anyone");
  assert.deepEqual(helper, real);
});

test("for a person outside a home, the helper's call options hold the scope a real user route gets", async () => {
  const { request } = await signUpPerson(app);
  const { real, helper } = await scopes(request, "/api/test-call-options/me");
  assert.equal(typeof real.actor, "string", "the route has its person");
  assert.deepEqual(helper, real);
});

test("for a person in their home, the helper's call options hold the scope a real home route gets", async () => {
  const { request, home } = await signUpPerson(app);
  const { real, helper } = await scopes(request, `/api/w/${home}/test-call-options`);
  assert.equal(typeof real.workspace, "string", "the route has its home");
  assert.deepEqual(helper, real);
});
