import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import Fastify from "fastify";
import { withAppEnvironmentMeta } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { frameworkErrors, serveBuild } from "../../server.js";
import { compressible, precompressBuild, precompressFile } from "../../server/lib/precompress.js";
import { tempFolder } from "../support/tempFolder.mjs";

// The page as the build writes it: big enough to compress, as the real one (12 KB) is.
const PAGE = `<!doctype html><html><head><title>Mercbot</title>\n${Array.from({ length: 60 }, (_, index) => `<link rel="modulepreload" href="/assets/part${index}-3f9aB2c1.js">`).join("\n")}</head></html>`;
// The runtime environment the server is made with, and the page as it sends it: with that environment's meta tag.
const ENV = Object.freeze({ APP_ENV: "test" });
const SENT_PAGE = withAppEnvironmentMeta(PAGE, "test");
// What a reproducible build dates every file (SOURCE_DATE_EPOCH, Nix's 1 January 1970 00:00:01).
const BUILD_TIME = new Date(1000);
// A built chunk as Vite writes one: big enough to compress, and compressing well, as code does.
const CHUNK = Array.from({ length: 400 }, (_, index) => `export const part${index} = () => "Mercbot's chunk, part ${index}";`).join("\n");

/** The service worker as a release's build writes it (workerRelease.js): the same length every release, and dated alike. */
async function writeWorker(distRoot, release) {
  const file = path.join(distRoot, "sw.js");
  await writeFile(file, `const RELEASE = "${release}";\n${CHUNK}`);
  await precompressFile(file);
  for (const copy of [file, `${file}.br`, `${file}.gz`]) await utimes(copy, BUILD_TIME, BUILD_TIME);
  return file;
}

// A server with only the built files and the fallback, as server.js registers them (serveBuild), over a built folder with
// the page, one small built file, one chunk with the Brotli and gzip copies the build writes beside it
// (precompressBuild), robots.txt, a file in assets/ not named by its content, and the service worker; or over no build.
// The build is the folder `dist` of the server's own, beside the server's files (package.json, server.js), as it is.
async function builtServer(context, { built = true } = {}) {
  const serverRoot = await tempFolder(context, "mercbot-page-fallback-");
  const distRoot = path.join(serverRoot, "dist");
  await mkdir(distRoot);
  await writeFile(path.join(serverRoot, "package.json"), SERVER_FILE);
  await writeFile(path.join(serverRoot, "server.js"), SERVER_FILE);
  if (built) {
    await mkdir(path.join(distRoot, "assets"));
    await writeFile(path.join(distRoot, "index.html"), PAGE);
    await writeFile(path.join(distRoot, "assets", "app-3f9aB2c1.js"), "export {};\n");
    await writeFile(path.join(distRoot, "assets", "index-8c1eD4f0.js"), CHUNK);
    await precompressFile(path.join(distRoot, "assets", "index-8c1eD4f0.js"));
    await writeFile(path.join(distRoot, "robots.txt"), "User-agent: *\n");
    await writeFile(path.join(distRoot, "assets", "notes.txt"), "Not named by its content.\n");
    await writeWorker(distRoot, "a".repeat(16));
  }
  const app = Fastify();
  context.after(() => app.close());
  // JSKIT's onSend hook as createInstalledRuntime registers it before every route (registerAppEnvironmentPage, which the
  // kernel doesn't export): every HTML page sent as text or bytes is read as text and given the environment's meta tag,
  // so a compressed page sent as bytes arrives garbled; a stream goes as it is.
  app.addHook("onSend", async (request, reply, payload) => {
    if (!/^text\/html\b/iu.test(String(reply.getHeader("content-type") || ""))) return payload;
    if (typeof payload !== "string" && !Buffer.isBuffer(payload)) return payload;
    reply.removeHeader("content-length");
    const page = withAppEnvironmentMeta(String(payload), ENV.APP_ENV);
    return typeof payload === "string" ? page : Buffer.from(page, "utf8");
  });
  await serveBuild(app, { distRoot, spaDocument: built ? PAGE : "", env: ENV });
  return { app, distRoot };
}

const fallbackServer = async (context, options) => (await builtServer(context, options)).app;

// What the server's own files beside the build hold, which no request ever reads.
const SERVER_FILE = "server's own file, never sent";

// Every 404 answers the same words, naming nothing of the request (D-284).
const NOT_FOUND = Object.freeze({ message: "Not found.", error: "Not Found", statusCode: 404 });

test("a 404 echoes neither the request's method nor its path", async (context) => {
  const app = await fallbackServer(context);
  for (const [method, url] of [["GET", "/api/nope<script>"], ["DELETE", "/nope"], ["GET", "/assets/<b>x</b>.js"], ["PROPFIND", "/w/home"]]) {
    const answer = await app.inject({ method, url });
    assert.deepEqual([answer.statusCode, answer.body], [404, JSON.stringify(NOT_FOUND)], `${method} ${url}`);
  }
});

test("an address that isn't a valid one is refused without echoing it", async (context) => {
  const app = Fastify({ frameworkErrors });
  context.after(() => app.close());
  await serveBuild(app, { distRoot: await tempFolder(context, "mercbot-bad-url-"), spaDocument: PAGE, env: ENV });
  for (const url of ["/%zz<script>", "/api/%zz"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.deepEqual([answer.statusCode, answer.body], [400, JSON.stringify({ message: "Bad request.", error: "Bad Request", statusCode: 400 })], url);
  }
});

test("a page path gets the page, whatever its later segments hold", async (context) => {
  const app = await fallbackServer(context);
  for (const url of ["/", "/help", "/w/home/apps/people", "/w/home/apps/people/report.v2/notes"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.equal(answer.statusCode, 200, url);
    assert.match(answer.headers["content-type"], /^text\/html/u, url);
    assert.equal(answer.body, SENT_PAGE, url);
  }
});

test("built files are served, and a path that names a file is never the page", async (context) => {
  const app = await fallbackServer(context);
  const script = await app.inject({ method: "GET", url: "/assets/app-3f9aB2c1.js" });
  assert.equal(script.statusCode, 200);
  assert.equal(script.body, "export {};\n");
  assert.equal((await app.inject({ method: "GET", url: "/robots.txt" })).statusCode, 200);
  // Relative path confusion: the page answered for a built file with more path after it, so the browser read the
  // page's relative references against the file's folder. Now each is a 404.
  for (const url of ["/assets/app-3f9aB2c1.js/jw33v/mv", "/assets/app-3f9aB2c1.css/x", "/assets", "/assets/missing", "/robots.txt/jw33v/mv", "/sitemap.xml/x", "/missing.js"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.deepEqual([answer.statusCode, answer.json()], [404, NOT_FOUND], url);
  }
});

test("a path climbing out of the build, its dots or slashes encoded or not, is a 404 and never the server's own files", async (context) => {
  const app = await fallbackServer(context);
  for (const url of [
    "/..%2fpackage.json", "/%2e%2e/package.json", "/%2e%2e%2fpackage.json", "/../package.json", "/assets/../../package.json",
    "/assets/%2e%2e/%2e%2e/server.js", "/assets/..%2f..%2fserver.js", "/assets/%2e%2e%2f%2e%2e%2fserver.js", "/assets/..%5c..%5cserver.js",
    "/.%2e/server.js", "//../server.js"
  ]) {
    const answer = await app.inject({ method: "GET", url });
    assert.deepEqual([answer.statusCode, answer.json()], [404, NOT_FOUND], url);
  }
});

test("API paths and other methods get the JSON 404, and without a build so do pages", async (context) => {
  const app = await fallbackServer(context);
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/missing" })).json(), NOT_FOUND);
  assert.deepEqual((await app.inject({ method: "POST", url: "/help" })).json(), NOT_FOUND);
  const unbuilt = await fallbackServer(context, { built: false });
  const answer = await unbuilt.inject({ method: "GET", url: "/help" });
  assert.deepEqual([answer.statusCode, answer.json()], [404, { error: "Frontend build is not available. Run `npm run build`." }]);
});

test("a built chunk goes as its Brotli copy to a browser that accepts it, else gzip's, with the same type and cache headers", async (context) => {
  const app = await fallbackServer(context);
  const raw = Buffer.byteLength(CHUNK);
  const plain = await app.inject({ method: "GET", url: "/assets/index-8c1eD4f0.js" });
  assert.equal(plain.headers["content-type"], "application/javascript; charset=utf-8");
  const brotli = await app.inject({ method: "GET", url: "/assets/index-8c1eD4f0.js", headers: { "accept-encoding": "gzip, deflate, br" } });
  assert.equal(brotli.statusCode, 200);
  assert.equal(brotli.headers["content-encoding"], "br");
  assert.equal(brotli.headers["content-type"], plain.headers["content-type"]);
  assert.equal(brotli.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(brotli.headers.vary, "accept-encoding");
  assert.equal(brotliDecompressSync(brotli.rawPayload).toString("utf8"), CHUNK);
  assert.ok(brotli.rawPayload.length * 10 < raw, `${brotli.rawPayload.length} bytes sent for a ${raw}-byte chunk`);
  const gzip = await app.inject({ method: "GET", url: "/assets/index-8c1eD4f0.js", headers: { "accept-encoding": "gzip" } });
  assert.equal(gzip.headers["content-encoding"], "gzip");
  assert.equal(gzip.headers["content-type"], plain.headers["content-type"]);
  assert.equal(gzip.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(gunzipSync(gzip.rawPayload).toString("utf8"), CHUNK);
  assert.ok(gzip.rawPayload.length * 10 < raw, `${gzip.rawPayload.length} bytes sent for a ${raw}-byte chunk`);
});

test("a built chunk goes as it is to a request that accepts no compression, and a file with no copy always does", async (context) => {
  const app = await fallbackServer(context);
  const plain = await app.inject({ method: "GET", url: "/assets/index-8c1eD4f0.js" });
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(plain.rawPayload.length, Buffer.byteLength(CHUNK));
  assert.equal(plain.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(plain.headers.vary, "accept-encoding");
  const small = await app.inject({ method: "GET", url: "/assets/app-3f9aB2c1.js", headers: { "accept-encoding": "br, gzip" } });
  assert.equal(small.headers["content-encoding"], undefined);
  assert.equal(small.body, "export {};\n");
});

test("the page is checked anew each load, answered \"not modified\" while it is the same, and compressed when asked", async (context) => {
  const app = await fallbackServer(context);
  const first = await app.inject({ method: "GET", url: "/w/home/apps", headers: { "accept-encoding": "gzip, deflate, br" } });
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers["cache-control"], "no-cache");
  assert.equal(first.headers.vary, "accept-encoding");
  assert.equal(first.headers["content-encoding"], "br");
  assert.equal(brotliDecompressSync(first.rawPayload).toString("utf8"), SENT_PAGE);
  assert.equal(Number(first.headers["content-length"]), first.rawPayload.length);
  assert.ok(first.rawPayload.length * 4 < Buffer.byteLength(PAGE), `${first.rawPayload.length} bytes sent for a ${Buffer.byteLength(PAGE)}-byte page`);
  const tag = first.headers.etag;
  assert.match(tag, /^W\/"[\w-]{16,}"$/u);
  const gzip = await app.inject({ method: "GET", url: "/", headers: { "accept-encoding": "gzip" } });
  assert.deepEqual([gzip.headers["content-encoding"], gunzipSync(gzip.rawPayload).toString("utf8"), gzip.headers.etag], ["gzip", SENT_PAGE, tag]);
  const plain = await app.inject({ method: "GET", url: "/" });
  assert.deepEqual([plain.headers["content-encoding"], plain.body, plain.headers.etag], [undefined, SENT_PAGE, tag]);
  const again = await app.inject({ method: "GET", url: "/help", headers: { "if-none-match": tag, "accept-encoding": "br" } });
  assert.deepEqual([again.statusCode, again.rawPayload.length, again.headers.etag, again.headers["cache-control"]], [304, 0, tag, "no-cache"]);
  const other = await app.inject({ method: "GET", url: "/", headers: { "if-none-match": 'W/"another"' } });
  assert.deepEqual([other.statusCode, other.body], [200, SENT_PAGE]);
});

test("the page skips an encoding its request refuses with q=0, by name or through *", async (context) => {
  const app = await fallbackServer(context);
  const sent = async (acceptEncoding) => {
    const answer = await app.inject({ method: "GET", url: "/", headers: { "accept-encoding": acceptEncoding } });
    const encoding = answer.headers["content-encoding"];
    const text = encoding === "br" ? brotliDecompressSync(answer.rawPayload) : encoding === "gzip" ? gunzipSync(answer.rawPayload) : answer.rawPayload;
    return [encoding, text.toString("utf8")];
  };
  assert.deepEqual(await sent("br;q=0, gzip"), ["gzip", SENT_PAGE]);
  assert.deepEqual(await sent("br;q=0, gzip;q=0"), [undefined, SENT_PAGE]);
  assert.deepEqual(await sent("*;q=0"), [undefined, SENT_PAGE]);
  assert.deepEqual(await sent("*"), ["br", SENT_PAGE]);
  assert.deepEqual(await sent("br;q=0, *"), ["gzip", SENT_PAGE]);
});

test("the page is \"not modified\" for If-None-Match * and for its tag anywhere in a list", async (context) => {
  const app = await fallbackServer(context);
  const { etag: tag } = (await app.inject({ method: "GET", url: "/" })).headers;
  const status = async (ifNoneMatch) => (await app.inject({ method: "GET", url: "/", headers: { "if-none-match": ifNoneMatch } })).statusCode;
  assert.equal(await status("*"), 304);
  assert.equal(await status(`W/"other", ${tag}`), 304);
  assert.equal(await status(`W/"other", W/"another"`), 200);
});

test("a file not named by its content is checked anew each load against its content, never its date", async (context) => {
  const { app, distRoot } = await builtServer(context);
  for (const url of ["/sw.js", "/robots.txt", "/assets/notes.txt"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.equal(answer.statusCode, 200, url);
    assert.equal(answer.headers["cache-control"], "no-cache", url);
    assert.match(answer.headers.etag ?? "", /^W\/"[\w-]{16,}"$/u, url);
    // A reproducible build dates every file alike, so a date says nothing of a change.
    assert.equal(answer.headers["last-modified"], undefined, url);
  }
  const first = await app.inject({ method: "GET", url: "/sw.js", headers: { "accept-encoding": "br" } });
  assert.equal(first.headers["content-encoding"], "br");
  const same = await app.inject({ method: "GET", url: "/sw.js", headers: { "if-none-match": first.headers.etag, "accept-encoding": "br" } });
  assert.deepEqual([same.statusCode, same.rawPayload.length, same.headers["cache-control"]], [304, 0, "no-cache"]);
  // The next release's worker: the same length, the same date, another release.
  await writeWorker(distRoot, "b".repeat(16));
  const next = await app.inject({ method: "GET", url: "/sw.js", headers: { "if-none-match": first.headers.etag, "if-modified-since": BUILD_TIME.toUTCString(), "accept-encoding": "br" } });
  assert.equal(next.statusCode, 200);
  assert.notEqual(next.headers.etag, first.headers.etag);
  assert.match(brotliDecompressSync(next.rawPayload).toString("utf8"), /^const RELEASE = "b{16}";/u);
});

test("only a file named by its content's hash is kept for good", async (context) => {
  const app = await fallbackServer(context);
  const hashed = await app.inject({ method: "GET", url: "/assets/app-3f9aB2c1.js" });
  assert.equal(hashed.headers["cache-control"], "public, max-age=31536000, immutable");
  const unhashed = await app.inject({ method: "GET", url: "/assets/notes.txt" });
  assert.equal(unhashed.headers["cache-control"], "no-cache");
});

test("the build compresses its text files of a kilobyte or more, the root's too, never its fonts or pictures", async (context) => {
  assert.equal(compressible("assets/index-8c1eD4f0.js", 2048), true);
  assert.equal(compressible("assets/index-8c1eD4f0.css", 2048), true);
  assert.equal(compressible("assets/emscripten-module-uFzwHH0Y.wasm", 503130), true);
  assert.equal(compressible("assets/app-3f9aB2c1.js", 11), false);
  assert.equal(compressible("assets/roboto-flex-latin-wght-normal-n-dP9qr2.woff2", 34320), false);
  assert.equal(compressible("assets/logo-a1b2.png", 9000), false);
  assert.equal(compressible("sw.js", 4096), true);
  assert.equal(compressible("manifest.webmanifest", 1760), true);
  assert.equal(compressible("offline.html", 2048), true);
  assert.equal(compressible("app-icons/icon-512.png", 9000), false);
  assert.equal(compressible("sw.js", 900), false);
  // Bytes that don't compress (a picture's, say, under another name) make copies no smaller than the file, so neither is
  // written and the file itself is sent.
  const folder = await tempFolder(context, "mercbot-precompress-");
  await writeFile(path.join(folder, "random.js"), randomBytes(2048));
  assert.deepEqual(await precompressFile(path.join(folder, "random.js")), { raw: 2048, br: 0, gz: 0 });
  assert.deepEqual(await readdir(folder), ["random.js"]);
});

test("the build writes the copies beside every file worth compressing, in its folders and at its root, and beside no other", async (context) => {
  const dist = await tempFolder(context, "mercbot-precompress-build-");
  await mkdir(path.join(dist, "assets", "fonts"), { recursive: true });
  await writeFile(path.join(dist, "sw.js"), CHUNK);
  await writeFile(path.join(dist, "assets", "index-8c1eD4f0.js"), CHUNK);
  await writeFile(path.join(dist, "assets", "fonts", "roboto-n-dP9qr2.woff2"), CHUNK);
  await writeFile(path.join(dist, "assets", "app-3f9aB2c1.js"), "export {};\n");
  await precompressBuild().writeBundle.handler({ dir: dist });
  assert.deepEqual((await readdir(dist, { recursive: true })).map((name) => name.split(path.sep).join("/")).sort(), [
    "assets",
    "assets/app-3f9aB2c1.js",
    "assets/fonts",
    "assets/fonts/roboto-n-dP9qr2.woff2",
    "assets/index-8c1eD4f0.js",
    "assets/index-8c1eD4f0.js.br",
    "assets/index-8c1eD4f0.js.gz",
    "sw.js",
    "sw.js.br",
    "sw.js.gz"
  ]);
});
