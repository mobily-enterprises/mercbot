import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { chromium } from "@playwright/test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createServerWith } from "../../server.js";
import { PICTURE_MS, createScreenPictures } from "../../packages/apps/src/server/screenPictures.js";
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

test("a member of the home gets their draft screen as a PNG at a phone's width", { skip }, async () => {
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

// Behind the proxy several servers need (D-15), an outside request reaches the server from the proxy, which may be on
// this machine, naming its client in X-Forwarded-For or Forwarded; the server trusts a proxy on this machine (its
// trustProxy, TRUSTED_PROXIES unset), so its request.ip is the client's. A ticket is still refused: this machine is its
// connection's own address with nothing forwarded.
test("a ticket is refused from outside through a proxy on this machine, whatever it forwards", { skip }, async () => {
  for (const headers of [{ "x-forwarded-for": "203.0.113.9" }, { forwarded: "for=203.0.113.9" }, { "x-forwarded-for": "127.0.0.1" }]) {
    const ticket = ticketFor(pat, "main");
    const forwarded = await app.inject({ method: "GET", url: pageOf("main", ticket), remoteAddress: "127.0.0.1", headers });
    assert.equal(forwarded.statusCode, 403, JSON.stringify(headers));
    assert.equal(forwarded.headers["set-cookie"], undefined);
  }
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

/**
 * A loopback site whose page says it is busy until its read of /ready is answered (`ready()`), then grows to 1200 pixels.
 * The page tells the site (/looking) when something first looks for a busy element on it, as the picture's wait does.
 */
async function openingSite(context) {
  let looked;
  const looking = new Promise((resolve) => { looked = resolve; });
  const held = [];
  const site = createHttpServer((request, response) => {
    if (request.url === "/looking") {
      looked();
      return void response.writeHead(204).end();
    }
    if (request.url === "/ready") return void held.push(() => response.writeHead(204).end());
    if (request.url !== "/page") return void response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Page</title><body style=\"margin:0\">" +
      "<div id=\"bones\" aria-busy=\"true\">Opening the app…</div><script>" +
      "const find = document.querySelector.bind(document); let told = false;" +
      "document.querySelector = (selector) => { if (!told && selector.includes(\"aria-busy\")) { told = true; fetch(\"/looking\"); } return find(selector); };" +
      "fetch(\"/ready\").then(() => { document.getElementById(\"bones\").remove(); document.body.style.height = \"1200px\"; });" +
      "</script>");
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => {
    site.closeAllConnections();
    site.close(resolve);
  }));
  return { url: `http://127.0.0.1:${site.address().port}/page`, looking, ready: () => held.splice(0).forEach((answer) => answer()) };
}

// An app's page says it is still opening, and each list still reading its rows, by aria-busy (AppOpening.vue, AppList.vue):
// the picture waits for that to end, so a look describes the screen, never its loading bones. The page here stays busy,
// its network quiet but for its one held read, until the picture is looking for its busy parts; then it opens and grows.
test("a picture waits for the page to stop saying it is busy", { skip }, async (context) => {
  const opening = await openingSite(context);
  const pictures = createScreenPictures({ env: { PATH: `${bin}:${process.env.PATH}` } });
  const picture = pictures.draw({ url: opening.url, width: 390 });
  const first = await Promise.race([opening.looking.then(() => "looking for busy parts"), picture.then(() => "drawn")]);
  opening.ready();
  assert.deepEqual([first, sizeOf(await picture)], ["looking for busy parts", { width: 390, height: 1200 }]);
});

/** The colours at a picture's points, "r,g,b", read by drawing it in a browser. */
async function coloursAt(png, points) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    return await page.evaluate(async ({ src, at }) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const drawn = canvas.getContext("2d");
      drawn.drawImage(image, 0, 0);
      return at.map(([x, y]) => Array.from(drawn.getImageData(x, y, 1, 1).data.slice(0, 3)).join(","));
    }, { src: `data:image/png;base64,${png.toString("base64")}`, at: points });
  } finally {
    await browser.close();
  }
}

// A long page's bar fixed to the screen's bottom (an app's bottom navigation) is drawn at the picture's bottom, where a
// person sees it, never across the page's middle at a phone screen's height.
test("a long page's bottom bar is drawn at the picture's bottom", { skip }, async (context) => {
  const long = await recordingSite(context, () => "<!doctype html><title>Page</title>" +
    "<body style=\"margin:0;background:#fff\"><div style=\"height:2000px\">A long page</div>" +
    "<nav style=\"position:fixed;left:0;right:0;bottom:0;height:60px;background:#f00\"></nav>");
  const pictures = createScreenPictures({ env: { PATH: `${bin}:${process.env.PATH}` } });
  const png = await pictures.draw({ url: `${long.origin}/page`, width: 390 });
  assert.deepEqual(sizeOf(png), { width: 390, height: 2000 });
  assert.deepEqual(await coloursAt(png, [[195, 1970], [195, 814]]), ["255,0,0", "255,255,255"], "the bar at the bottom, the page where a phone's screen ends");
});

test("the picture's page loads only from its own address", { skip }, async (context) => {
  const far = await recordingSite(context, () => "");
  const own = await recordingSite(context, () => "<!doctype html><title>Page</title><p>Own page</p>" +
    `<img src="/own.png"><img src="${far.origin}/far.png">` +
    `<script>fetch("${far.origin}/fetched").catch(() => {});</script>`);
  const pictures = createScreenPictures({ env: { PATH: `${bin}:${process.env.PATH}` } });
  const png = await pictures.draw({ url: `${own.origin}/page`, width: 390 });
  assert.deepEqual(sizeOf(png), { width: 390, height: 844 });
  assert.deepEqual(far.asked, []);
  assert.deepEqual(own.asked.filter((asked) => asked !== "/favicon.ico"), ["/page", "/own.png"]);
});

/**
 * A loopback site whose page is held until `answer(status)`, then answers at once with that status. `asked(n)` waits
 * for its nth request of the page; `closed()` for the first held request's connection to close (its browser gone).
 */
async function heldSite(context) {
  const held = [];
  const waiters = [];
  let status = null;
  let requests = 0;
  const site = createHttpServer((request, response) => {
    if (request.url !== "/page") return void response.writeHead(404).end();
    const respond = (code) => response.writeHead(code, { "content-type": "text/html" }).end("<!doctype html><title>Page</title><p>Drawn</p>");
    requests += 1;
    for (const waiter of waiters.filter((entry) => entry.count <= requests)) waiter.resolve();
    if (status) return void respond(status);
    held.push({ respond, closed: new Promise((resolve) => response.on("close", resolve)) });
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => {
    site.closeAllConnections();
    site.close(resolve);
  }));
  return {
    url: `http://127.0.0.1:${site.address().port}/page`,
    asked: (count) => (requests >= count ? Promise.resolve() : new Promise((resolve) => waiters.push({ count, resolve }))),
    closed: () => held[0].closed,
    answer: (code) => {
      status = code;
      for (const each of held.splice(0)) each.respond(code);
    }
  };
}

const BUSY = { status: 429, code: "apps_picture_busy" };

// One picture is drawn at a time on a server, and three more wait their turn; the next is refused as busy. A picture
// that fails frees its place as one drawn does, or the server would refuse every picture after a few failures. The one
// drawn here is held at its page until the others wait; those behind it fail before any browser starts (an address that
// isn't one), so the queue is seen with one browser.
test("a server draws one picture while three wait, refuses the next as busy, and frees each place, a failed picture's too", { skip }, async (context) => {
  const pictures = createScreenPictures({ env: { PATH: `${bin}:${process.env.PATH}` } });
  const settled = (picture) => picture.then(() => "drawn", (error) => error.code);
  const refusing = await heldSite(context);
  const first = [settled(pictures.draw({ url: refusing.url })), ...Array.from({ length: 3 }, () => settled(pictures.draw({ url: "nowhere" })))];
  await assert.rejects(pictures.draw({ url: "nowhere" }), BUSY);
  await refusing.asked(1);
  refusing.answer(401);
  assert.deepEqual(await Promise.all(first), ["apps_picture_refused", "ERR_INVALID_URL", "ERR_INVALID_URL", "ERR_INVALID_URL"]);
  // A turn of the event loop: what the last failure started (its place freed) has run.
  await new Promise((resolve) => setImmediate(resolve));
  const again = Array.from({ length: 4 }, () => settled(pictures.draw({ url: "nowhere" })));
  await assert.rejects(pictures.draw({ url: "nowhere" }), BUSY);
  assert.deepEqual(await Promise.all(again), Array(4).fill("ERR_INVALID_URL"));
});

// Each picture has PICTURE_MS from its browser's start; a page that never answers is refused then, and its browser
// closed. The picture's own limit passes on a clock the test moves (the browser's own waits run as they do).
test("a page that doesn't answer within the picture's time is refused, and its browser closed", { skip }, async (context) => {
  const clock = moduleClock(context, "packages/apps/src/server/screenPictures.js");
  const pictures = createScreenPictures({ env: { PATH: `${bin}:${process.env.PATH}` } });
  const silent = await heldSite(context);
  const picture = pictures.draw({ url: silent.url });
  await silent.asked(1);
  await clock.advance(PICTURE_MS);
  await assert.rejects(picture, { status: 504, code: "apps_picture_timeout" });
  await silent.closed();
});

/** Whether a process is still running: signal 0 checks it is there without touching it. */
const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// A browser slow to start may outlast the picture's time: the picture is refused then, and the browser closed once it
// has started, never left running. The server's `chromium` here is a stand-in on its PATH that says its process id and
// waits for the test's word before it becomes the real Chromium, so the picture's time passes while the browser starts.
test("a browser still starting when the picture's time ends is closed once it has started", { skip }, async (context) => {
  const slow = await mkdtemp(path.join(os.tmpdir(), "mercbot-slow-chromium-"));
  const started = path.join(slow, "started");
  const go = path.join(slow, "go");
  execFileSync("mkfifo", [started, go]);
  await writeFile(path.join(slow, "chromium"), `#!/bin/sh\necho $$ > '${started}'\nread word < '${go}'\nexec '${CHROMIUM}' "$@"\n`, { mode: 0o755 });
  let pid = null;
  context.after(async () => {
    if (pid && running(pid)) process.kill(pid, "SIGKILL");
    await rm(slow, { recursive: true, force: true });
  });
  const clock = moduleClock(context, "packages/apps/src/server/screenPictures.js");
  const pictures = createScreenPictures({ env: { PATH: `${slow}:${process.env.PATH}` } });
  const picture = pictures.draw({ url: "http://127.0.0.1:9/page" });
  pid = Number(await readFile(started, "utf8"));
  await clock.advance(PICTURE_MS);
  await assert.rejects(picture, { status: 504, code: "apps_picture_timeout" });
  assert.equal(running(pid), true, "the browser is still starting");
  await writeFile(go, "go\n");
  // Its start ends, then its close: a bound only a browser left running reaches.
  for (const end = performance.now() + 5_000; running(pid);) {
    assert.ok(performance.now() < end, "the browser that started after the picture's time is closed");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});
