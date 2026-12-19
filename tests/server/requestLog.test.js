import assert from "node:assert/strict";
import { Writable } from "node:stream";
import test from "node:test";
import Fastify from "fastify";
import { buildLoggerOptions } from "../../server/lib/loggerOptions.js";

// The request log never holds what opens something on its own (D-284): a sign-in provider's code and state on the way
// back (the sign-in page /auth/login, Connect apps' /api/connections/callback), a computer screen's ticket, a stream's
// ticket or a signed link, the token of an email change or a password reset, a sign-up's confirmation link and a sign-in
// link. Each is logged as its name alone, in any address; every other part of the address stays as it was.

const SECRET = "Zq8pL2xV9mN4bK7cR1tY6wE3";

/** The address the request log names for `url`, as the server's own logger serializes a request. */
function loggedUrl(url) {
  const { req } = buildLoggerOptions({}).serializers;
  return req({ method: "GET", url, headers: {}, host: "mercbot.test", ip: "10.0.0.1", socket: { remotePort: 4000 } }).url;
}

test("a sign-in provider's code and state are logged without their values", () => {
  assert.equal(loggedUrl(`/auth/login?code=${SECRET}&state=${SECRET}x&scope=email`), "/auth/login?code=…&state=…&scope=email");
  assert.equal(loggedUrl(`/api/connections/callback?state=${SECRET}&code=${SECRET}&iss=https%3A%2F%2Faccounts.google.com`),
    "/api/connections/callback?state=…&code=…&iss=https%3A%2F%2Faccounts.google.com");
});

test("a computer screen's ticket, a stream's ticket and a signed link are logged without their values", () => {
  assert.equal(loggedUrl(`/api/computer-vnc?ticket=control-7-${SECRET}`), "/api/computer-vnc?ticket=…");
  assert.equal(loggedUrl(`/api/w/home/news?jskit_ticket=${SECRET}`), "/api/w/home/news?jskit_ticket=…");
  assert.equal(loggedUrl(`/api/w/home/files/content?path=%2Ffiles%2Fa.png&jskit_link=${SECRET}`), "/api/w/home/files/content?path=%2Ffiles%2Fa.png&jskit_link=…");
});

test("an email change's or a password reset's token is logged without its value", () => {
  assert.equal(loggedUrl(`/auth/email-change?token=${SECRET}`), "/auth/email-change?token=…");
  assert.equal(loggedUrl(`/auth/reset-password?token=${SECRET}&type=recovery`), "/auth/reset-password?token=…&type=recovery");
});

test("a sign-up's confirmation link and a sign-in link are logged without their tokens", () => {
  assert.equal(loggedUrl(`/auth/login?confirmation_token=${SECRET}&returnTo=%2Fhome`), "/auth/login?confirmation_token=…&returnTo=%2Fhome");
  assert.equal(loggedUrl(`/a/home/contact?signin=${SECRET}`), "/a/home/contact?signin=…");
});

test("an address with none of them is logged as it is", () => {
  for (const kept of ["/api/w/home/files?folder=%2Ffiles%2Fshared&q=code", "/w/home/apps/people?state_of=open", "/help", "/api/x?encode=1&tokens=2"]) {
    assert.equal(loggedUrl(kept), kept);
  }
});

test("a request the server logs holds none of the values, from its arrival to its answer", async (context) => {
  const lines = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    }
  });
  const app = Fastify({ logger: { ...buildLoggerOptions({}), stream } });
  app.get("/auth/login", async () => "page");
  context.after(() => app.close());
  assert.equal((await app.inject({ method: "GET", url: `/auth/login?code=${SECRET}&state=${SECRET}` })).statusCode, 200);
  assert.deepEqual(lines.map((line) => JSON.parse(line)).map((line) => [line.msg, line.req?.url ?? line.res?.statusCode]),
    [["incoming request", "/auth/login?code=…&state=…"], ["request completed", 200]]);
  assert.equal(lines.filter((line) => line.includes(SECRET)).length, 0);
});
