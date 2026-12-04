import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { pushKeysOf } from "../../packages/account/src/server/pushKeys.js";
import { createServer } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// People's notifications through the app's real routes (D-133), which are JSKIT's push-core's (D-262), on the
// disposable test database: the key browsers subscribe with is still the one made from MERCBOT_PUSH_SECRET, so every
// subscription made before keeps working; nobody signed out reaches them; a push address that isn't a push service's
// is refused before anything is kept; another person's device can't be removed or forgotten.
for (const name of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "TEST_DB_NAME"]) {
  assert.ok(process.env[name]?.trim(), `${name} must explicitly identify a disposable test database.`);
}
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const runtimeEnv = {
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "push-routes-test-only-secret",
  AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
  MERCBOT_PUSH_SECRET: "push-routes-test-only-push-secret",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
};
const PASSWORD = "Push-routes-test-password-2026!";
const KEYS = { p256dh: `B${"x".repeat(86)}`, auth: "abcdefghijklmnop" };

/** Someone registered and signed in: their session. */
async function person(app, label) {
  const request = browser(app);
  assert.equal((await request("GET", "/api/session")).status, 200);
  const registered = await request("POST", "/api/register", { json: { email: `${label}-${randomUUID()}@example.test`, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  return request;
}

test("the notification routes keep to the signed-in person's own, with the server's own key, and refuse what's wrong", async (context) => {
  const app = await createServer({ runtimeEnv });
  context.after(() => app.close());
  const ann = await person(app, "ann");
  const ben = await person(app, "ben");

  // Signed out: refused, a malformed body included, with no field errors.
  const anonymous = browser(app);
  await anonymous("GET", "/api/session");
  for (const [method, path, payload] of [["GET", "/api/push", undefined], ["PUT", "/api/push/settings", "\"hello\""],
    ["POST", "/api/push/devices", { token: 42 }], ["POST", "/api/push/devices/forget", { token: 42 }], ["DELETE", "/api/push/devices/1", undefined]]) {
    const answer = await anonymous(method, path, { json: payload });
    assert.equal(answer.status, 401, `${method} ${path}`);
    assert.equal(JSON.stringify(answer.body).includes("fieldErrors"), false, `${method} ${path} names no fields`);
  }

  // The key browsers subscribe with is the one every subscription since D-133 was made with.
  const overview = await ann("GET", "/api/push");
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  assert.deepEqual([overview.body.publicKey, overview.body.configured.webpush, overview.body.devices],
    [pushKeysOf(runtimeEnv.MERCBOT_PUSH_SECRET).publicKey, true, []]);

  // A push address inside the network, or not a push service's, is refused; a real one is kept.
  for (const token of ["https://127.0.0.1:3001/api/health", "https://169.254.169.254/latest", "https://example.test/x"]) {
    const refused = await ann("POST", "/api/push/devices", { json: { kind: "webpush", token, ...KEYS } });
    assert.deepEqual([refused.status, refused.body?.code ?? refused.body?.error?.code], [400, "push.device.endpointRefused"], token);
  }
  const token = "https://fcm.googleapis.com/fcm/send/ann";
  const kept = await ann("POST", "/api/push/devices", { json: { kind: "webpush", token, ...KEYS, label: "Chrome on Mac" } });
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  const device = kept.body;
  // Another site's page making Ann's browser send a change, without the page's CSRF token: refused, nothing changed.
  assert.equal((await ann("DELETE", `/api/push/devices/${device.id}`, { csrf: false })).status, 403);
  // Ben can't see, remove or forget Ann's device.
  assert.deepEqual((await ben("GET", "/api/push")).body.devices, []);
  await ben("DELETE", `/api/push/devices/${device.id}`);
  await ben("POST", "/api/push/devices/forget", { json: { kind: "webpush", token } });
  assert.deepEqual((await ann("GET", "/api/push")).body.devices.map(({ kind, label }) => ({ kind, label })), [{ kind: "webpush", label: "Chrome on Mac" }]);
  // Signing out, Ann's browser has the server forget it by its push address.
  const forgotten = await ann("POST", "/api/push/devices/forget", { json: { kind: "webpush", token } });
  assert.deepEqual([forgotten.status, forgotten.body], [200, { ok: true }]);
  assert.deepEqual((await ann("GET", "/api/push")).body.devices, []);
});
