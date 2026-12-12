import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { driveStandIn } from "../../packages/files/src/server/driveStorage.js";
import { answerDriveToken, registerDriveTokenRoute } from "../../packages/files/src/server/driveTokenRoute.js";
import { DriveKeyError } from "../../packages/files/src/server/remoteMounts.js";

// Where a Google Drive mount's rclone asks this server for a key (driveTokenRoute.js, D-80): answered as a token
// endpoint answers (RFC 6749 §5), only to this machine's own connections that came through no proxy, and the stand-in
// Drive's settings, read only outside staging and production (driveStorage.js, D-87). Nothing installed is needed.
const FORM = { grant_type: "refresh_token", refresh_token: "mount-key" };
const OWN_SOCKET = { remoteAddress: "127.0.0.1", localAddress: "127.0.0.1" };
const asked = (mounts, request = {}) => answerDriveToken(mounts, { socket: OWN_SOCKET, headers: {}, form: FORM, ...request });
const keys = { token: async (key) => ({ access_token: `for-${key}`, token_type: "Bearer", expires_in: 300 }) };

test("the token route answers only this machine's own key requests, as a token endpoint does", async () => {
  assert.deepEqual(await asked(keys), { status: 200, body: { access_token: "for-mount-key", token_type: "Bearer", expires_in: 300 } });
  assert.equal((await asked(keys, { socket: { remoteAddress: "10.1.2.3", localAddress: "10.1.2.3" } })).status, 200, "the server's own address");
  assert.deepEqual(await asked(keys, { socket: { remoteAddress: "203.0.113.5", localAddress: "10.1.2.3" } }), { status: 403, body: { error: "access_denied" } });
  assert.deepEqual(await asked(keys, { headers: { "x-forwarded-for": "203.0.113.5" } }), { status: 403, body: { error: "access_denied" } }, "came through the proxy");
  assert.deepEqual(await asked(keys, { headers: { forwarded: "for=203.0.113.5" } }), { status: 403, body: { error: "access_denied" } }, "came through the proxy");
  assert.deepEqual(await asked(keys, { form: { grant_type: "authorization_code", code: "x" } }), { status: 400, body: { error: "unsupported_grant_type" } });
});

test("a key the home may no longer have is refused as invalid_grant, so rclone stops asking", async () => {
  const refused = { token: async () => { throw new DriveKeyError(true); } };
  assert.deepEqual(await asked(refused), { status: 400, body: { error: "invalid_grant" } });
});

test("a key that can't be had right now answers temporarily_unavailable, so rclone asks again", async () => {
  const notNow = { token: async () => { throw new DriveKeyError(false); } };
  assert.deepEqual(await asked(notNow), { status: 503, body: { error: "temporarily_unavailable" } });
});

test("any other failure while getting a key is the route's own error, not a token answer", async () => {
  const broken = { token: async () => { throw new Error("The database went away."); } };
  await assert.rejects(asked(broken), { message: "The database went away." });
});

// The app's own hooks finish a reply later (@fastify/cookie's onSend), and a route that sends without returning the
// reply is answered a second time: in a Test Preview each key rclone asked for logged a 500 and "Reply was already sent".
test("the token route answers each key request once, with the app's later-finishing hooks", async (context) => {
  const logged = [];
  const server = Fastify({ logger: { level: "warn", stream: { write: (line) => void logged.push(JSON.parse(line).msg) } } });
  context.after(() => server.server.listening && server.close());
  server.addHook("onSend", async (_request, _reply, payload) => {
    await new Promise((resolve) => setImmediate(resolve));
    return payload;
  });
  await registerDriveTokenRoute(server, keys);
  // Over a real connection, as rclone asks: Fastify sends a second time only to a request with a socket.
  const origin = await server.listen({ host: "127.0.0.1", port: 0 });
  const answer = await fetch(`${origin}/api/files/drive-token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=refresh_token&refresh_token=mount-key"
  });
  assert.deepEqual([answer.status, answer.headers.get("cache-control"), await answer.json()], [
    200, "no-store", { access_token: "for-mount-key", token_type: "Bearer", expires_in: 300 }
  ]);
  await server.close();
  assert.deepEqual(logged, []);
});

test("the stand-in Drive, its proxy and its test authority are never used in staging or production", () => {
  const standIn = { MERCBOT_TEST_GOOGLE_DRIVE_URL: "http://127.0.0.1:9", MERCBOT_TEST_GOOGLE_DRIVE_PROXY: "http://127.0.0.1:8", MERCBOT_TEST_GOOGLE_DRIVE_CA: "/tmp/ca.pem", APP_ENV: "test" };
  assert.deepEqual(driveStandIn(standIn), { url: "http://127.0.0.1:9", proxy: "http://127.0.0.1:8", ca: "/tmp/ca.pem" });
  for (const where of ["staging", "production"]) assert.equal(driveStandIn({ ...standIn, APP_ENV: where }), null, where);
  assert.equal(driveStandIn({}), null);
});
