import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { registerSecurityHeaders } from "@jskit-ai/kernel/server/http";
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
