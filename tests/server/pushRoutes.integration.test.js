import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { pushKeysOf } from "../../packages/account/src/server/pushKeys.js";
import { createServer } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// People's notifications through the app's real routes (D-133), which are JSKIT's push-core's (D-262), on the
// disposable test database: the key browsers subscribe with is still the one made from MERCBOT_PUSH_SECRET, so every
// subscription made before keeps working; nobody signed out reaches them; a push address that isn't a push service's
// is refused before anything is kept; another person's device can't be removed or forgotten. One server for the file,
// booted in `before`; each test keeps devices of its own push addresses.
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

let app;
let ann;
let ben;

before(async () => {
  app = await createServer({ runtimeEnv });
  ann = await person(app, "ann");
  ben = await person(app, "ben");
});

after(() => app?.close());

/** Keeps a device for `who` at a push address of the test's own: the device as answered. */
async function kept(who, name, label = "Chrome on Mac") {
  const token = `https://fcm.googleapis.com/fcm/send/${name}-${randomUUID()}`;
  const answer = await who("POST", "/api/push/devices", { json: { kind: "webpush", token, ...KEYS, label } });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return { ...answer.body, token };
}

/** The ids of `who`'s devices, as their settings list them. */
const devicesOf = async (who) => (await who("GET", "/api/push")).body.devices.map((device) => String(device.id));

const SIGNED_OUT = Object.freeze({ status: 401, body: { error: "Authentication required.", code: "auth.session.required", params: {} } });

test("signed out, every notification route is refused, a malformed body included, naming no field", async () => {
  const anonymous = browser(app);
  await anonymous("GET", "/api/session");
  for (const [method, path, payload] of [["GET", "/api/push", undefined], ["PUT", "/api/push/settings", "\"hello\""],
    ["POST", "/api/push/devices", { token: 42 }], ["POST", "/api/push/devices/forget", { token: 42 }], ["DELETE", "/api/push/devices/1", undefined]]) {
    const answer = await anonymous(method, path, { json: payload });
    // The same refusal for each, naming no field.
    assert.deepEqual({ status: answer.status, body: answer.body }, SIGNED_OUT, `${method} ${path}`);
  }
});

test("the key browsers subscribe with is the one every subscription since D-133 was made with", async () => {
  const overview = await ben("GET", "/api/push");
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  assert.deepEqual([overview.body.publicKey, overview.body.configured.webpush], [pushKeysOf(runtimeEnv.MERCBOT_PUSH_SECRET).publicKey, true]);
});

test("a push address inside the network, or not a push service's, is refused before anything is kept; a push service's is kept", async () => {
  const before = await devicesOf(ann);
  for (const token of ["https://127.0.0.1:3001/api/health", "https://169.254.169.254/latest", "https://example.test/x"]) {
    const refused = await ann("POST", "/api/push/devices", { json: { kind: "webpush", token, ...KEYS } });
    assert.deepEqual([refused.status, refused.body?.code ?? refused.body?.error?.code], [400, "push.device.endpointRefused"], token);
  }
  assert.deepEqual(await devicesOf(ann), before, "none of them kept");
  const device = await kept(ann, "ann-phone", "Chrome on Android");
  assert.deepEqual(await devicesOf(ann), [...before, String(device.id)]);
});

test("another site's page can't have a person's browser remove their device without the page's CSRF token", async () => {
  const device = await kept(ann, "ann-csrf");
  assert.equal((await ann("DELETE", `/api/push/devices/${device.id}`, { csrf: false })).status, 403);
  assert.equal((await devicesOf(ann)).includes(String(device.id)), true);
});

test("another person can't see, remove or forget someone's device", async () => {
  const device = await kept(ann, "ann-mac");
  assert.equal((await devicesOf(ben)).includes(String(device.id)), false);
  const removing = await ben("DELETE", `/api/push/devices/${device.id}`);
  const forgetting = await ben("POST", "/api/push/devices/forget", { json: { kind: "webpush", token: device.token } });
  assert.deepEqual([removing.status, forgetting.status, forgetting.body], [404, 200, { ok: true }], "as if there were no such device");
  const mine = (await ann("GET", "/api/push")).body.devices.find((entry) => String(entry.id) === String(device.id));
  assert.deepEqual([mine?.kind, mine?.label], ["webpush", "Chrome on Mac"]);
});

test("signing out, a person's browser has the server forget it by its push address", async () => {
  const device = await kept(ann, "ann-leaving");
  const forgotten = await ann("POST", "/api/push/devices/forget", { json: { kind: "webpush", token: device.token } });
  assert.deepEqual([forgotten.status, forgotten.body], [200, { ok: true }]);
  assert.equal((await devicesOf(ann)).includes(String(device.id)), false);
});
