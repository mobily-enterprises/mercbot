import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import {
  carryTicks,
  describePage,
  isPagePath,
  pageKeyOf,
  prepareForSave,
  readPage,
  setTicks,
  withShell,
  withStandalonePolicy,
  withoutForbidden,
  withoutScripts,
  writePage
} from "../../packages/files/src/server/pageDocument.js";
import { createPageFiles, __testables as pageFilesTestables } from "../../packages/files/src/server/pageFiles.js";
import { pageHeaders } from "../../packages/files/src/server/pageHeaders.js";
import { createPages, __testables as pagesTestables } from "../../packages/files/src/server/pages.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { buildLoggerOptions } from "../../server/lib/loggerOptions.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

const { partOf } = pagesTestables;
const { fetchOutside, LIMITS } = pageFilesTestables;

// Rich HTML pages (D-74): what a page is saved as, what is taken out of it, the headers that seal it,
// the addresses its token reaches, and the files copied in from outside, against a local web server.

test("a page's path is an .html file in a Pages folder of a bot's folder for everyone or of the home's", () => {
  for (const good of ["/files/bot/Pages/party.html", "/files/shared/Pages/plan.html", "/files/bot/Trips/Pages/rome.html"]) assert.ok(isPagePath(good), good);
  for (const bad of [
    "/files/chat/Pages/party.html",
    "/files/bot/Pages/party.md",
    "/files/bot/party.html",
    "/files/bot/Pages/../secret.html",
    "/files/bot/Pages//party.html",
    "/files/bot/Pages/sub/party.html",
    "files/bot/Pages/party.html"
  ]) assert.equal(isPagePath(bad), false, bad);
});

test("a saved page is a whole document with its key, and keeps nothing that loads ahead or leaves", () => {
  const document = readPage(
    "<title>Party</title><base href='https://evil.example/'><meta http-equiv='refresh' content='0;url=https://evil.example'>" +
    "<link rel='prefetch' href='https://evil.example/x'><h1>Party</h1><p>Saturday at eight.</p>" +
    "<iframe src='https://evil.example'></iframe><object data='x'></object><embed src='y'><a href='https://a.example' ping='https://evil.example'>A</a>"
  );
  const removed = prepareForSave(document, { title: "Party", key: "key-1" });
  assert.deepEqual(removed.sort(), ["base", "embed", "iframe", "link rel=\"prefetch\"", "meta http-equiv=\"refresh\"", "object"]);
  const html = writePage(document);
  assert.match(html, /^<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="mercbot-page" content="key-1">/u);
  assert.match(html, /<meta name="viewport"/u);
  assert.doesNotMatch(html, /<iframe|<object|<embed|<base|http-equiv|prefetch|ping=/u);
  assert.equal(pageKeyOf(readPage(html)), "key-1");
  assert.deepEqual(describePage(readPage(html)), { title: "Party", summary: "Saturday at eight." });
  // Saved again, the page keeps one key and one character set.
  const again = readPage(html);
  prepareForSave(again, { title: "Party", key: "key-1" });
  assert.equal(writePage(again).match(/mercbot-page/gu).length, 1);
  assert.equal(writePage(again).match(/charset/gu).length, 1);
});

test("ticks are saved into the file, by each checklist item's place", () => {
  const document = readPage("<ul class='checklist'><li>Raincoat</li><li data-done>Snacks</li></ul><ul><li>Not a checklist</li></ul><ul class='checklist'><li>Map</li></ul>");
  assert.equal(setTicks(document, [{ tick: 0, done: true }, { tick: 1, done: false }, { tick: 2, done: true }, { tick: 9, done: true }]), 3);
  const html = writePage(document);
  assert.match(html, /<li data-done="">Raincoat<\/li><li>Snacks<\/li>/u);
  assert.match(html, /<li data-done="">Map<\/li>/u);
  assert.match(html, /<li>Not a checklist<\/li>/u);
  assert.equal(setTicks(document, [{ tick: 0, done: true }]), 0, "a tick already there changes nothing");
});

// Plan B and Plan C both list a Passport: ticking Plan B's ticks only Plan B's when the page is saved again with Plan D.
test("a page saved again ticks items with the same words as often, and in the order, they were ticked before", () => {
  const document = readPage(
    "<ul class='checklist'><li>Passport</li><li>Snacks</li></ul><ul class='checklist'><li>Passport</li><li>Map</li></ul>" +
      "<ul class='checklist'><li>Passport</li></ul>"
  );
  const before = readPage("<ul class='checklist'><li data-done>Passport</li><li>Snacks</li></ul><ul class='checklist'><li>Passport</li><li data-done>Map</li></ul>");
  assert.equal(carryTicks(document, before), 2);
  assert.deepEqual(writePage(document).match(/<li[^>]*>[^<]*<\/li>/gu), [
    '<li data-done="">Passport</li>', "<li>Snacks</li>", "<li>Passport</li>", '<li data-done="">Map</li>', "<li>Passport</li>"
  ]);
});

test("a page saved again that ticks items itself keeps its own ticks, none carried from before", () => {
  const document = readPage("<ul class='checklist'><li>Raincoat</li><li data-done>Snacks</li></ul>");
  assert.equal(carryTicks(document, readPage("<ul class='checklist'><li data-done>Raincoat</li><li>Snacks</li></ul>")), 0);
  assert.match(writePage(document), /<li>Raincoat<\/li><li data-done="">Snacks<\/li>/u);
});

test("a page without its scripts keeps its text and loses every way to run one", () => {
  const document = readPage(
    "<p onclick='steal()'>Hello</p><script>steal()</script><a href='java\tscript:steal()' target='_top'>A</a>" +
    "<a href=' JAVASCRIPT:steal()'>B</a><a href='https://ok.example'>C</a><img src='x.files/a.png' onerror='steal()'>" +
    "<form action='javascript:steal()'><button formaction='vbscript:x'>Go</button></form><svg><a xlink:href='javascript:x'>S</a></svg>" +
    "<iframe srcdoc='<script>x</script>'></iframe><template><script>later()</script></template><object data='data:text/html,<script>x</script>'></object>"
  );
  withoutForbidden(document);
  withoutScripts(document);
  const html = writePage(document);
  assert.doesNotMatch(html, /script|onclick|onerror|target=|vbscript|steal/iu);
  assert.match(html, /<p>Hello<\/p>/u);
  assert.match(html, /<a href="https:\/\/ok.example">C<\/a>/u);
});

test("the shell goes first, after the character set, and numbers what the helper needs", () => {
  const document = readPage("<meta charset='utf-8'><title>T</title><ul class='checklist'><li>A</li><li>B</li></ul><a class='card' href='https://www.museum.example/visit'>Museum</a>");
  withShell(document, { css: "body{}", helper: "/* helper */" });
  withStandalonePolicy(document);
  const html = writePage(document);
  assert.match(html, /<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'[^"]*connect-src 'none'[^"]*"><style id="mercbot-shell">body\{\}<\/style><script>\/\* helper \*\/<\/script><title>/u);
  assert.match(html, /<li data-tick="0">A<\/li><li data-tick="1">B<\/li>/u);
  assert.match(html, /data-domain="museum.example"/u);
});

test("a page's headers seal it: its own files only, no requests, forms, frames or workers, no referrer", () => {
  const framed = pageHeaders({ scripts: true });
  const policy = framed["content-security-policy"];
  for (const directive of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "frame-src 'none'", "child-src 'none'", "worker-src 'none'",
    "object-src 'none'", "base-uri 'none'", "frame-ancestors 'self'", "sandbox allow-scripts", "script-src 'self' 'unsafe-inline' 'unsafe-eval'"]) {
    assert.ok(policy.split("; ").includes(directive), directive);
  }
  assert.doesNotMatch(policy, /allow-same-origin|allow-forms|allow-popups|allow-top-navigation|https?:/u);
  assert.equal(framed["referrer-policy"], "no-referrer");
  assert.match(framed["permissions-policy"], /camera=\(\).*geolocation=\(\).*microphone=\(\)/u);
  assert.equal(framed["x-content-type-options"], "nosniff");
  const alone = pageHeaders({ scripts: false })["content-security-policy"].split("; ");
  assert.ok(alone.includes("script-src 'none'") && alone.includes("sandbox") && alone.includes("frame-ancestors 'none'"));
});

test("a page's address reaches only its own document and the files in its folder", () => {
  const page = "/files/bot/Pages/party.html";
  assert.deepEqual(partOf(page, "party.html"), { document: true });
  assert.deepEqual(partOf(page, "party.files/abc-cake.png"), { file: "/files/bot/Pages/party.files/abc-cake.png", ext: "png" });
  for (const bad of ["other.html", "party.files/../other.html", "party.files/%2e%2e/secret.png", "party.files/x.html", "party.files/x.pdf", "party.files//x.png",
    "../party.html", "party.files/", "%E0%A4%A"]) {
    assert.equal(partOf(page, bad), null, bad);
  }
});

/** A local web server answering with `handler`, closed with its connections when the test ends: its address. */
async function listening(context, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

/** A local web server answering each path from `answers`: [status, type, body]. */
function webServer(context, answers) {
  return listening(context, (request, response) => {
    const [status, type, body, headers = {}] = answers[request.url] || [404, "text/plain", "missing"];
    response.writeHead(status, { ...(type ? { "content-type": type } : {}), ...headers });
    response.end(body);
  });
}

/** A file store in a folder of the test's own, and a Public chat's place in it, where its bot saves pages. */
async function pageStore(context) {
  const store = fileStoreIn(await tempFolder(context, "mb-pages-"));
  // A Public chat's place: its bot saves pages in /files/bot (a private chat's only reads there, D13).
  return { store, place: store.placeFor({ homeId: "1", chatId: "4", chatKind: "public", botId: "2" }) };
}

/** Every page's shell's style sheet. */
const shellCss = () => readFile(new URL("../../packages/files/src/server/page-shell/shell.css", import.meta.url), "utf8");

test("saving copies what a page loads from outside into its folder, and takes out what it can't", async (context) => {
  const site = await webServer(context, {
    "/cake.png": [200, "image/png", "PNG-BYTES"],
    "/look.css": [200, "text/css", "body { background: url('paper.png'); } @import url('more.css'); h1 { font-family: x; src: url(/font.woff2); }"],
    "/paper.png": [200, "image/png", "PAPER"],
    "/font.woff2": [200, "font/woff2", "FONT"],
    "/chart.js": [200, "application/javascript", "window.chart = 1;"],
    "/page.html": [200, "text/html", "<p>not a picture</p>"],
    "/moved.png": [302, null, "", { location: "/cake.png" }]
  });
  const { store, place } = await pageStore(context);
  const uploads = await store.resolve(place, "/files/chat/Pictures");
  await mkdir(uploads, { recursive: true });
  await writeFile(path.join(uploads, "invite.png"), "INVITE");
  const files = createPageFiles({ store, insecure: true });
  const document = readPage(
    `<img src="${site}/cake.png"><img src="${site}/moved.png"><img src="/files/chat/Pictures/invite.png"><link rel="stylesheet" href="${site}/look.css">` +
    `<script src="${site}/chart.js"></script><img src="${site}/page.html"><img src="${site}/gone.png"><img src="ftp://files.example/x.png">` +
    `<img src="/files/chat/secret.pdf"><img srcset="${site}/cake.png 1x, ${site}/gone.png 2x"><div style="background:url(${site}/paper.png)">x</div>`
  );
  const { copied, removed } = await files.bringIn(document, { place, pagePath: "/files/bot/Pages/party.html" });
  const html = writePage(document);
  assert.equal(copied, 6, "cake, moved, the chat's picture, the style sheet, the library and the paper");
  assert.deepEqual(removed.map((entry) => entry.address).sort(), ["/files/chat/secret.pdf", `${site}/gone.png`, `${site}/page.html`, "ftp://files.example/x.png", "more.css"].sort());
  assert.match(removed.find((entry) => entry.address === `${site}/page.html`).why, /can't hold text\/html/u);
  assert.match(removed.find((entry) => entry.address === `${site}/gone.png`).why, /answered 404/u);
  assert.doesNotMatch(html, /127\.0\.0\.1|ftp:|secret/u, "nothing outside is named any more");
  assert.match(html, /<img src="party.files\/[0-9a-f]{12}-cake.png">/u);
  assert.match(html, /srcset="party.files\/[0-9a-f]{12}-cake.png 1x"/u);
  assert.match(html, /<script src="party.files\/[0-9a-f]{12}-chart.js"><\/script>/u);
  const kept = await readdir(await store.resolve(place, "/files/bot/Pages/party.files"));
  assert.deepEqual(kept.map((name) => name.replace(/^[0-9a-f]{12}-/u, "")).sort(), ["cake.png", "chart.js", "font.woff2", "invite.png", "look.css", "moved.png", "paper.png"]);
});

test("saving never fetches from a private address, by name or by number", async (context) => {
  const site = await webServer(context, { "/cake.png": [200, "image/png", "PNG"] });
  const { store, place } = await pageStore(context);
  const files = createPageFiles({ store });
  const port = new URL(site).port;
  const document = readPage(`<img src="${site}/cake.png"><img src="http://localhost:${port}/cake.png"><img src="http://[::1]:${port}/cake.png">` +
    `<img src="http://[::ffff:127.0.0.1]:${port}/cake.png"><img src="http://10.0.0.1/cake.png">`);
  const { copied, removed } = await files.bringIn(document, { place, pagePath: "/files/bot/Pages/party.html" });
  assert.equal(copied, 0);
  const privateAddress = "it's a private network address";
  assert.deepEqual(removed.map((entry) => [entry.address, entry.why]), [
    [`${site}/cake.png`, privateAddress],
    [`http://[::1]:${port}/cake.png`, privateAddress],
    [`http://[::ffff:127.0.0.1]:${port}/cake.png`, privateAddress],
    [`http://localhost:${port}/cake.png`, "localhost is a private network address"],
    ["http://10.0.0.1/cake.png", privateAddress]
  ]);
  assert.doesNotMatch(writePage(document), /<img/u);
});

test("a site that sends slowly is given up on in time, however steadily it trickles", async (context) => {
  // One byte every 50 ms: never idle long enough for an idle timeout, so only a deadline stops it. The deadline passes
  // on a clock the test moves, at its real length.
  let sending = () => {};
  const sent = new Promise((resolve) => (sending = resolve));
  const site = await listening(context, (request, response) => {
    response.writeHead(200, { "content-type": "image/png" });
    response.write("x", sending);
    const drip = setInterval(() => response.write("x"), 50);
    response.on("close", () => clearInterval(drip));
  });
  const clock = moduleClock(context, "files/src/server/pageFiles.js");
  let settled = null;
  const fetched = fetchOutside(`${site}/slow.png`, { insecure: true, maxBytes: 1024 * 1024, until: Date.now() + LIMITS.seconds * 1000 })
    .then(() => (settled = "fetched"), (caught) => (settled = caught.message));
  await sent;
  await clock.advance(LIMITS.seconds * 1000 - 50);
  assert.equal(settled, null, "still fetching just before its deadline");
  await clock.advance(50);
  await fetched;
  assert.equal(settled, "it didn't arrive within 10 seconds");
});

test("a site's redirects are checked as its first address is: at most three, and only to web addresses", async (context) => {
  const site = await listening(context, (request, response) => {
    const hop = /^\/hop\/(\d+)$/u.exec(request.url);
    if (hop && Number(hop[1]) < 4) response.writeHead(302, { location: `/hop/${Number(hop[1]) + 1}` }).end();
    else if (request.url === "/to-file") response.writeHead(302, { location: "file:///etc/passwd" }).end();
    else response.writeHead(200, { "content-type": "image/png" }).end("png");
  });
  const fetched = (address) => fetchOutside(`${site}${address}`, { insecure: true, maxBytes: 1024, until: Date.now() + 5000 })
    .then((answer) => answer.data.toString(), (caught) => caught.message);
  assert.equal(await fetched("/hop/1"), "png", "three redirects are followed");
  assert.equal(await fetched("/hop/0"), "it redirects too many times");
  assert.equal(await fetched("/to-file"), "it isn't a web address");
});

// A page's save reads where the home keeps its files (file_storage, D-26) for every one of its own files it names,
// unless they're looked up together: one ask a save, with 3 pictures as with 30.
test("saving a page asks where the home keeps its files as often with 30 of its own pictures as with 3", async (context) => {
  const dir = await tempFolder(context, "mb-pages-asks-");
  let asked = 0;
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => {
    asked += 1;
    return null;
  }, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId: "1", chatId: "4", chatKind: "public", botId: "2" });
  const files = createPageFiles({ store });
  const pictures = await store.resolve(place, "/files/chat/Pictures");
  const own = await store.resolve(place, "/files/bot/Pages/party.files");
  await mkdir(pictures, { recursive: true });
  await mkdir(own, { recursive: true });
  /** Where the home keeps its files, asked while a page naming `count` of the chat's pictures and `count` of its own files is saved. */
  const asks = async (count) => {
    let html = "";
    for (let at = 0; at < count; at += 1) {
      await writeFile(path.join(pictures, `p${count}-${at}.png`), `PICTURE ${at}`);
      await writeFile(path.join(own, `o${count}-${at}.png`), `OWN ${at}`);
      html += `<img src="/files/chat/Pictures/p${count}-${at}.png"><img src="party.files/o${count}-${at}.png">`;
    }
    const document = readPage(`${html}<img src="/files/chat/Pictures/gone.png">`);
    asked = 0;
    const { copied, removed } = await files.bringIn(document, { place, pagePath: "/files/bot/Pages/party.html" });
    assert.equal(copied, count, "each of the chat's pictures is copied in, the page's own are kept as they are");
    assert.deepEqual(removed.map((entry) => entry.address), ["/files/chat/Pictures/gone.png"]);
    assert.match(writePage(document), new RegExp(`src="party.files/o${count}-${count - 1}.png"`, "u"));
    return asked;
  };
  const few = await asks(3);
  const many = await asks(30);
  assert.equal(many, few, `with 3 of each ${few} asks, with 30 ${many}`);
  assert.equal(few, 3, "once for the page's folder, once for the files it names, and once for the folder its copies are written in");
});

/** Pages on the test's own store, their versions kept by a stand-in that holds none. */
const pagesIn = (store) => createPages({
  store,
  resources: { pageVersions: { query: async () => ({ records: [] }), create: async () => null } },
  systemContext: () => ({ forWorkspace: () => ({}) }),
  env: {}
});

// A bot saving a whole page again (adding Plan C's tab) writes its checklist without the person's ticks: each comes
// back on the item with the same words, wherever it moved.
test("a page saved again keeps the ticks of the items it still has, found by their words", async (context) => {
  const { store, place } = await pageStore(context);
  const pages = pagesIn(store);
  await pages.save({ place, title: "Trip", slug: "trip", content: "<ul class='checklist'><li>Raincoat</li><li>Snacks</li><li>Map</li></ul>" });
  const real = await store.resolve(place, "/files/bot/Pages/trip.html");
  await writeFile(real, (await readFile(real, "utf8")).replace("<li>Raincoat", "<li data-done>Raincoat").replace("<li>Map", "<li data-done>Map"));
  await pages.save({
    place,
    title: "Trip",
    slug: "trip",
    content: "<section class='tabs'><section title='Plan B'><ul class='checklist'><li>Snacks</li><li> Map </li></ul></section>" +
      "<section title='Plan C'><ul class='checklist'><li>Raincoat</li><li>Umbrella</li></ul></section></section>"
  });
  const items = writePage(readPage(await readFile(real, "utf8"))).match(/<li[^>]*>[^<]*<\/li>/gu);
  assert.deepEqual(items, ["<li>Snacks</li>", '<li data-done=""> Map </li>', '<li data-done="">Raincoat</li>', "<li>Umbrella</li>"]);
});

// A standalone copy (GET …/pages/copy, anyone in the home) puts the page's style sheets inside it, and theirs inside
// them. Style sheets a bot wrote may name each other, or themselves: each is read once and named nowhere inside itself,
// so the copy ends, whatever they name.
test("a standalone copy reads each of the page's style sheets once, however they name each other or themselves", async (context) => {
  const { store } = await pageStore(context);
  const place = store.botPlace({ homeId: "1", botId: "2" });
  const folder = await store.resolve(place, "/files/bot/Pages/party.files");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "look.css"), "body { background: url(look.css); } h1 { background: url(more.css); }");
  await writeFile(path.join(folder, "more.css"), "p { background: url(look.css); } a { background: url(more.css); }");
  const reads = [];
  const counted = { ...store, existingFile: (...args) => {
    reads.push(args[1]);
    return reads.length > 20 ? Promise.reject(new Error("read again and again")) : store.existingFile(...args);
  } };
  const files = createPageFiles({ store: counted });
  const data = (address) => Buffer.from(String(address).replace(/^data:text\/css;base64,/u, ""), "base64").toString("utf8");
  const look = await files.asDataAddress(place, "/files/bot/Pages/party.html", "party.files/look.css");
  assert.deepEqual(reads, ["/files/bot/Pages/party.files/look.css", "/files/bot/Pages/party.files/more.css"]);
  const [, more] = /url\("(data:[^"]+)"\)/u.exec(data(look));
  assert.equal(data(look).replace(more, "MORE"), 'body { background: none; } h1 { background: url("MORE"); }');
  assert.equal(data(more), "p { background: none; } a { background: none; }");
});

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

test("a page the bot moves with move_file takes its versions along", async (context) => {
  const { store, place } = await pageStore(context);
  const real = await store.resolve(place, "/files/bot/Pages/party.html");
  await mkdir(path.dirname(real), { recursive: true });
  await writeFile(real, "<h1>Party</h1>");
  const changes = [];
  const files = { store, apps: { session: () => ({ close() {} }) }, pages: { pathChanged: async (change) => changes.push(change) } };
  const run = buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: null, files, place,
    seat: { id: "2", workspace_id: "1", user_id: "3", chat_id: "4", chat_bot_id: "9", chat: { id: "4", kind: "public" } } }));
  assert.equal((await run.tools.moveFile.execute({ from: "/files/bot/Pages/party.html", to: "/files/bot/Pages/fiesta.html" })).status, "moved");
  assert.deepEqual(changes, [{ homeId: "1", botId: "2", from: "/files/bot/Pages/party.html", to: "/files/bot/Pages/fiesta.html" }]);
});

// A page opens in its viewer's frame through a signed address (D-74). Where the copy sets no AUTH_LOCAL_SESSION_SECRET (a
// development or test server: the person's own Preview), the frames are signed with the secret JSKIT's sign-in already
// keeps there, in its store folder, so every server on that folder reads the same frames; it isn't "can't be shown".
test("without AUTH_LOCAL_SESSION_SECRET, a development server's pages open in their frames, signed as sign-in signs", async (context) => {
  const dir = await tempFolder(context, "mb-frames-");
  const store = fileStoreIn(path.join(dir, "files"));
  const real = await store.resolve(store.botPlace({ homeId: "1", botId: "2" }), "/files/bot/Pages/party.html");
  await mkdir(path.dirname(real), { recursive: true });
  await writeFile(real, "<h1>Party</h1>");
  const env = { APP_ENV: "development", AUTH_LOCAL_STORE_DIR: path.join(dir, "auth") };
  const pagesOn = () => createPages({ store, resources: { pageVersions: {} }, systemContext: () => ({ forWorkspace: () => ({}) }), env });
  const { src } = await pagesOn().frame({ homeId: "1", botId: "2", path: "/files/bot/Pages/party.html" });
  const [token, name] = src.replace("/api/pages/", "").split("/");
  assert.equal(name, "party.html");
  // Another server on the same store folder reads the frame the first one signed.
  const shown = await pagesOn().serve({ frameToken: token, rest: "party.html" });
  assert.match(String(shown.body), /<h1>Party<\/h1>/u);
});

// ui-style §8: every animation stops for a person who asks for reduced motion. A checklist's switch slides its knob
// and fades its colour; with reduced motion it changes at once. (What the browser draws is the e2e's; this is the rule
// every page's shell carries.)
test("a page's checklist switches don't move for a person who asks for reduced motion", async () => {
  const css = await shellCss();
  const reduced = /@media \(prefers-reduced-motion: reduce\) \{([^@]*)\}\s*$/u.exec(css)?.[1] ?? "";
  assert.match(reduced, /:where\(\.mb-switch\),\s*:where\(\.mb-switch\)::after \{\s*transition: none;\s*\}/u);
});

// docs/ui-style.md on every page's shell: a sealed page has no theme, so the light scheme's roles are written once at
// its top (§1) and every rule takes one; type on the scale at 400 and 600 (§2); the secondary focus ring (§10); the
// switch Mercbot's (§6); the one phone breakpoint (§7).
test("a page's shell takes Mercbot's roles, type scale, focus ring, switch and phone breakpoint", async () => {
  const css = await shellCss();
  const rules = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  const roles = /:where\(:root\) \{([^}]*)\}/u.exec(rules)?.[1] ?? "";
  assert.match(roles, /--mb-link: #005db7;/u);
  assert.match(roles, /--mb-secondary: #565f71;/u);
  const rest = rules.replace(/:where\(:root\) \{[^}]*\}/u, "").replace(/url\("data:[^"]*"\)/gu, "");
  assert.doesNotMatch(rest, /#[0-9a-f]{3,8}\b|rgb\((?!var)/iu, "no colour outside the roles");
  for (const [, size] of rest.matchAll(/font-size: ([^;]+);/gu)) assert.match(size, /^(11|12|13|14|15|18|22)px$/u);
  for (const [, weight] of rest.matchAll(/font-weight: ([^;]+);/gu)) assert.match(weight, /^(400|600)$/u);
  assert.match(rest, /:where\(:focus-visible\) \{\s*outline: 2px solid var\(--mb-secondary\);\s*outline-offset: 2px;\s*\}/u);
  assert.match(rest, /:where\(\.mb-switch\) \{[^}]*width: 36px;\s*height: 20px;/u);
  assert.deepEqual([...rest.matchAll(/@media \(max-width: (\d+)px\)/gu)].map((match) => match[1]), ["599"]);
});
