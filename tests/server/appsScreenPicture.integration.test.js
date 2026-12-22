import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { chromium } from "@playwright/test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createServerWith } from "../../server.js";
import { createScreenPictures } from "../../packages/apps/src/server/screenPictures.js";
import { TICKET_MS } from "../../packages/apps/src/server/pictureTickets.js";
import { forget, seedHome } from "./characterization/seed.mjs";
import { hostingSkip } from "../support/hostingSkip.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A draft screen as a picture (D-334): the server opens the app's own draft page in a headless Chromium on its own
// loopback address, at a phone's width, signed in by a one-time ticket as the person asking, and answers a PNG. The real
// server, listening on 127.0.0.1, with Playwright's Chromium on its PATH as `chromium`, as a server's packages give it.
// The ticket signs in only the person it was issued for, once, within its minute, only at the screen it names and only
// from this machine; the picture's browser reaches nothing but the page's own address. The server reads its database as
// it starts, so this file runs in the database suite.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const CHROMIUM = chromium.executablePath();
const skip = hostingSkip(existsSync(CHROMIUM) ? [] : ["Playwright's Chromium (npx playwright install chromium)"]);
const PASSWORD = "Screen-picture-test-password-2026!";

let app;
let knex;
let origin;
let bin;
let home;
let pat;
let sam;
const probe = {};

/** A PNG's width and height, from its header. */
const sizeOf = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

/** A person who signs up (which signs them in), with their own cookie jar and CSRF token, calling routes by inject. */
async function signUp(name) {
  const cookies = new Map();
  let csrf = null;
  const call = async (method, url, json, { remoteAddress } = {}) => {
    const response = await app.inject({
      method,
      url,
      payload: json,
      ...(remoteAddress ? { remoteAddress } : {}),
      headers: {
        ...(json === undefined ? {} : { "content-type": "application/json" }),
        cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
        ...(csrf ? { "x-csrf-token": csrf } : {})
      }
    });
    for (const cookie of response.cookies) cookies.set(cookie.name, cookie.value);
    const isJson = String(response.headers["content-type"] || "").includes("json");
    const body = isJson ? response.json() : response.rawPayload;
    if (body?.csrfToken) csrf = body.csrfToken;
    return { status: response.statusCode, body, headers: response.headers };
  };
  await call("GET", "/api/session");
  const email = `${name}-${randomUUID()}@example.test`;
  const signedUp = await call("POST", "/api/register", { email, password: PASSWORD });
  assert.equal(signedUp.status, 201, JSON.stringify(signedUp.body));
  const user = await knex("users").whereRaw("lower(email) = ?", [email]).first("id");
  return { id: String(user.id), name, call, cookie: () => [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") };
}

/** Calls a route with only the cookies a ticketed page set, as the picture's browser then does. */
const withCookies = (setCookies, method, url) => app.inject({
  method,
  url,
  headers: { cookie: setCookies.map((line) => line.split(";")[0]).join("; ") }
});

const DEFINITION = Object.freeze({
  home: "main",
  screens: {
    main: { content: [{ type: "text", value: "Hello from the draft" }] },
    other: { parent: "main", content: [{ type: "text", value: "Another screen" }] }
  }
});

before(async () => {
  if (skip) return;
  bin = await mkdtemp(path.join(os.tmpdir(), "mercbot-screen-picture-"));
  await symlink(CHROMIUM, path.join(bin, "chromium"));
  const base = testServerEnv();
  const AppsProbe = defineProvider({
    id: "test.screen-picture.apps",
    requires: { apps: "mercbot.apps" },
    setup: ({ apps }) => void Object.assign(probe, { apps })
  });
  app = await createServerWith({
    runtimeEnv: {
      ...base,
      PATH: `${bin}:${base.PATH}`,
      AUTH_LOCAL_SESSION_SECRET: "screen-picture-test-only-session-secret",
      AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
      DB_CLIENT: "pg",
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      APP_ENV: "test",
      PORT: "0",
      SERVER_SURFACE: "all"
    },
    gate: false,
    providers: [AppsProbe]
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  origin = `http://127.0.0.1:${app.server.address().port}`;
  knex = await connectTestDatabase();
  pat = await signUp("pat");
  sam = await signUp("sam");
  home = await seedHome(knex, pat.id);
  const options = requestContextOptions({
    user: { id: pat.id },
    workspace: { id: home.id, slug: home.slug },
    membership: { roleSid: "owner" },
    permissions: ["workspace.settings.update"]
  });
  const person = { type: "person", id: pat.id, name: "Pat" };
  await probe.apps.apps.createApp(person, { name: "Notes" }, options);
  const saved = await probe.apps.apps.saveDraft(person, "notes", DEFINITION, "", options);
  assert.deepEqual(saved.errors, []);
  probe.draft = String((await probe.apps.apps.find("notes", options)).draftVersionId);
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat, sam]);
  await knex?.destroy();
  if (bin) await rm(bin, { recursive: true, force: true });
});

/** The draft page's address a ticket for `screen` opens, as the route builds it. */
const pageOf = (screen, ticket) => `/w/${home.slug}/apps/notes/${screen}?version=draft&in=picture&draft=${probe.draft}&ticket=${ticket}`;
const ticketFor = (person, screen) => probe.apps.screenPictures.tickets.issue({ cookie: person.cookie(), path: `/w/${home.slug}/apps/notes/${screen}`, draft: probe.draft });

test("a member of the home gets their draft screen as a PNG at a phone's width", { skip, timeout: 30_000 }, async () => {
  const answered = await pat.call("POST", `${home.url}/apps/notes/screen-picture`, { screen: "main", width: 390 });
  assert.equal(answered.status, 200, String(answered.body));
  assert.equal(answered.headers["content-type"], "image/png");
  assert.deepEqual(sizeOf(answered.body), { width: 390, height: 844 });
});

test("someone signed in who isn't in the home gets nothing, as for a home that isn't there", { skip }, async () => {
  const answered = await sam.call("POST", `${home.url}/apps/notes/screen-picture`, { screen: "main", width: 390 });
  assert.equal(answered.status, 404);
  assert.notEqual(answered.headers["content-type"], "image/png");
});

test("a ticket signs its page in as the person it was issued for, and only once", { skip }, async () => {
  const ticket = ticketFor(pat, "main");
  const first = await fetch(`${origin}${pageOf("main", ticket)}`);
  const cookies = first.headers.getSetCookie();
  assert.deepEqual(cookies.map((line) => line.split(";")[0]).sort(), pat.cookie().split("; ").sort());
  const signedIn = await withCookies(cookies, "GET", `${home.url}/apps/notes?version=draft`);
  assert.equal(signedIn.statusCode, 200);
  assert.equal(signedIn.json().version.id, probe.draft);

  const again = await fetch(`${origin}${pageOf("main", ticket)}`);
  assert.equal(again.status, 403);
  assert.deepEqual(again.headers.getSetCookie(), []);
});

test("a ticket past its minute is refused", { skip }, async (context) => {
  const clock = moduleClock(context, "packages/apps/src/server/pictureTickets.js", { dates: true });
  const ticket = ticketFor(pat, "main");
  await clock.advance(TICKET_MS + 1);
  const late = await fetch(`${origin}${pageOf("main", ticket)}`);
  assert.equal(late.status, 403);
  assert.deepEqual(late.headers.getSetCookie(), []);
});

test("a ticket for one screen is refused at another", { skip }, async () => {
  const ticket = ticketFor(pat, "main");
  const elsewhere = await fetch(`${origin}${pageOf("other", ticket)}`);
  assert.equal(elsewhere.status, 403);
  assert.deepEqual(elsewhere.headers.getSetCookie(), []);
});

test("a ticket is refused from anywhere but this machine", { skip }, async () => {
  const ticket = ticketFor(pat, "main");
  const outside = await app.inject({ method: "GET", url: pageOf("main", ticket), remoteAddress: "203.0.113.9" });
  assert.equal(outside.statusCode, 403);
  assert.equal(outside.headers["set-cookie"], undefined);
});

/** A loopback site that records the paths it was asked for. */
async function recordingSite(context, page) {
  const asked = [];
  const site = createHttpServer((request, response) => {
    asked.push(request.url);
    if (request.url === "/page") response.writeHead(200, { "content-type": "text/html" }).end(page());
    else response.writeHead(404).end();
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => site.close(resolve)));
  return { asked, origin: `http://127.0.0.1:${site.address().port}` };
}

test("the picture's page loads only from its own address", { skip, timeout: 30_000 }, async (context) => {
  const far = await recordingSite(context, () => "");
  const own = await recordingSite(context, () => "<!doctype html><title>Page</title><p>Own page</p>" +
    `<img src="/own.png"><img src="${far.origin}/far.png"><img src="http://198.51.100.7/outside.png">` +
    `<script>fetch("${far.origin}/fetched").catch(() => {}); fetch("http://example.com/").catch(() => {});</script>`);
  const pictures = createScreenPictures({ env: { PATH: `${bin}:${process.env.PATH}` } });
  const png = await pictures.draw({ url: `${own.origin}/page`, width: 390 });
  assert.deepEqual(sizeOf(png), { width: 390, height: 844 });
  assert.deepEqual(far.asked, []);
  assert.deepEqual(own.asked.filter((asked) => asked !== "/favicon.ico"), ["/page", "/own.png"]);
});
