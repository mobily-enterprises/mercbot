import assert from "node:assert/strict";
import test from "node:test";
import { buildLoggerOptions } from "../../server/lib/loggerOptions.js";

// The server's log (server/lib/loggerOptions.js): its level from LOG_LEVEL, and a request's line, which never holds a
// page's token.

test("the server logs at LOG_LEVEL, info without it, so a test server set to warn doesn't log every request", () => {
  assert.equal(buildLoggerOptions({ LOG_LEVEL: "warn" }).level, "warn");
  assert.equal(buildLoggerOptions({ LOG_LEVEL: " " }).level, "info");
  assert.equal(buildLoggerOptions({}).level, "info");
});

test("the request log names a page's address without its token", () => {
  const { req } = buildLoggerOptions({}).serializers;
  const logged = (url) => req({ method: "GET", url, headers: {}, host: "mercbot.test", ip: "10.0.0.1", socket: { remotePort: 4000 } });
  const frame = `${Buffer.from(JSON.stringify({ h: "1", b: "2", p: "/files/bot/Pages/party.html", x: 1 })).toString("base64url")}.${"S".repeat(43)}`;
  assert.deepEqual(logged(`/api/pages/${frame}/party.html`), {
    method: "GET", url: "/api/pages/…/party.html", version: undefined, host: "mercbot.test", remoteAddress: "10.0.0.1", remotePort: 4000
  });
  assert.equal(logged(`/api/pages/${frame}/party.files/a.png?x=1`).url, "/api/pages/…/party.files/a.png?x=1");
  assert.equal(logged(`/api/w/home/bots/2/pages/${"T".repeat(43)}/party.html`).url, "/api/w/home/bots/2/pages/…/party.html", "a token under any pages folder");
  for (const kept of ["/api/w/home/bots/2/pages/frame?path=x", "/api/w/home/bots/2/pages/versions?path=x", "/api/files/pages-and-more", `/pages/${frame}/party.html`]) {
    assert.equal(logged(kept).url, kept, "other addresses are logged as they are");
  }
});
