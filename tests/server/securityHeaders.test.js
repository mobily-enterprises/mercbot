import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import http from "node:http";
import { registerSecurityHeaders, resolveSecurityHeaders } from "@jskit-ai/kernel/server/http";
import { createSocketIoServer } from "@jskit-ai/realtime/server/runtime";
import { config } from "../../config/server.js";

// Every page and answer in staging and production carries Mercbot's Permissions-Policy (only the camera and microphone,
// for photos and dictation, on Mercbot's own pages; no location, USB, serial, HID, MIDI, screen capture or motion
// sensors anywhere) and X-Frame-Options SAMEORIGIN, which old browsers read where the CSP's frame-ancestors is unknown
// (config/server.js, through JSKIT's securityHeaders).

/** The headers a staging or production answer carries, and an event stream's, which its route takes over. */
async function headersIn(context, APP_ENV, url = "/api/ping") {
  const app = Fastify();
  context.after(() => app.close());
  registerSecurityHeaders(app, { config, env: { APP_ENV } });
  app.get("/api/ping", async () => ({ ok: true }));
  // As Mercbot's event streams answer (bots' bot-events): no hook after the handler runs for a reply taken over.
  app.get("/api/events", async (_request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" });
    reply.raw.end(": connected\n\n");
  });
  return (await app.inject({ method: "GET", url })).headers;
}

test("production answers allow the camera and microphone on Mercbot's own pages and nothing else unused", async (context) => {
  const policy = String((await headersIn(context, "production"))["permissions-policy"] || "");
  const features = Object.fromEntries(policy.split(",").map((part) => part.trim().split("=")));
  assert.deepEqual(
    [features.camera, features.microphone, features.geolocation, features.usb, features.serial, features.hid, features["display-capture"]],
    ["(self)", "(self)", "()", "()", "()", "()", "()"]
  );
});

test("staging and production answers can be framed by Mercbot's own pages only, for old browsers too", async (context) => {
  assert.deepEqual(
    [(await headersIn(context, "staging"))["x-frame-options"], (await headersIn(context, "production"))["x-frame-options"]],
    ["SAMEORIGIN", "SAMEORIGIN"]
  );
});

test("a production event stream its route takes over carries the same security headers as every answer", async (context) => {
  const names = ["strict-transport-security", "content-security-policy", "permissions-policy", "x-frame-options", "x-content-type-options"];
  const [answer, stream] = [await headersIn(context, "production"), await headersIn(context, "production", "/api/events")];
  assert.deepEqual(
    [stream["content-type"], ...names.map((name) => stream[name])],
    ["text/event-stream", "max-age=31536000", answer["content-security-policy"], answer["permissions-policy"], "SAMEORIGIN", "nosniff"]
  );
});

// Socket.IO answers on the HTTP server itself, outside Fastify's hooks; JSKIT's realtime provider hands it the same
// security headers (createSocketIoServer's securityHeaders, from Mercbot's config), so a production long-polling refusal
// carries HSTS like every other answer (CASA DAST, ZAP 10035 on /socket.io/, 22 Dec 2026).
test("a production Socket.IO answer carries HSTS and the frame and feature policies, as every answer does", async (context) => {
  const server = http.createServer();
  const io = createSocketIoServer({ httpServer: server, securityHeaders: resolveSecurityHeaders({ config, env: { APP_ENV: "production" } }) });
  context.after(() => new Promise((done) => { io.close(); server.close(() => done()); }));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/socket.io/?EIO=4&transport=polling`);
  assert.deepEqual(
    [answer.status, answer.headers.get("strict-transport-security"), answer.headers.get("x-frame-options"), answer.headers.get("permissions-policy")],
    [400, "max-age=31536000", "SAMEORIGIN", (await headersIn(context, "production"))["permissions-policy"]]
  );
});
