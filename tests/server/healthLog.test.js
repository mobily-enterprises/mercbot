import assert from "node:assert/strict";
import { Writable } from "node:stream";
import test from "node:test";
import Fastify from "fastify";
import { registerHealth } from "../../server/lib/health.js";
import { buildLoggerOptions } from "../../server/lib/loggerOptions.js";

// A host asks the health check every few seconds (twice a second across a copy's servers), so the request log keeps
// none of its answers: at info each check would log two lines, and a host's saved log would hold little else. Every
// other request is still logged as before. The server is the server's own logger at info (server/lib/loggerOptions.js).

/** A server with the health check and one other route, and the lines its log wrote. */
function serverWithLog(context) {
  const lines = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      for (const line of String(chunk).split("\n").filter(Boolean)) lines.push(JSON.parse(line));
      done();
    }
  });
  const app = Fastify({ logger: { ...buildLoggerOptions({}), stream } });
  registerHealth(app);
  app.get("/api/other", async () => ({ ok: true }));
  context.after(() => app.close());
  return { app, lines };
}

test("the health check's answers leave no line in the request log", async (context) => {
  const { app, lines } = serverWithLog(context);
  for (const method of ["GET", "HEAD"]) {
    const response = await app.inject({ method, url: "/api/health" });
    assert.equal(response.statusCode, 200, method);
  }
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/health" })).json(), { ok: true, app: "account-app" });
  assert.deepEqual(lines.map((line) => line.msg), []);
});

test("every other request is still logged as it comes in and as it's answered", async (context) => {
  const { app, lines } = serverWithLog(context);
  assert.equal((await app.inject({ method: "GET", url: "/api/other" })).statusCode, 200);
  assert.deepEqual(lines.map((line) => [line.level, line.msg, line.req?.url ?? line.res?.statusCode]), [
    [30, "incoming request", "/api/other"],
    [30, "request completed", 200]
  ]);
});
