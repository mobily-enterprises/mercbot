import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import Fastify from "fastify";
import { serveBuild } from "../../server.js";
import { compressible, precompressFile } from "../../server/lib/precompress.js";

const PAGE = "<!doctype html><title>Mercbot</title>";
// A built chunk as Vite writes one: big enough to compress, and compressing well, as code does.
const CHUNK = Array.from({ length: 400 }, (_, index) => `export const part${index} = () => "Mercbot's chunk, part ${index}";`).join("\n");

// A server with only the built files and the fallback, as server.js registers them (serveBuild), over a built folder with
// the page, one small built file, one chunk with the Brotli and gzip copies the build writes beside it
// (precompressBuild), and robots.txt; or over no build at all.
async function fallbackServer(context, { built = true } = {}) {
  const distRoot = await mkdtemp(path.join(tmpdir(), "mercbot-page-fallback-"));
  context.after(() => rm(distRoot, { recursive: true, force: true }));
  if (built) {
    await mkdir(path.join(distRoot, "assets"));
    await writeFile(path.join(distRoot, "index.html"), PAGE);
    await writeFile(path.join(distRoot, "assets", "app-3f9a.js"), "export {};\n");
    await writeFile(path.join(distRoot, "assets", "index-8c1e.js"), CHUNK);
    await precompressFile(path.join(distRoot, "assets", "index-8c1e.js"));
    await writeFile(path.join(distRoot, "robots.txt"), "User-agent: *\n");
  }
  const app = Fastify();
  context.after(() => app.close());
  await serveBuild(app, { distRoot, spaDocument: built ? PAGE : "" });
  return app;
}

test("a page path gets the page, whatever its later segments hold", async (context) => {
  const app = await fallbackServer(context);
  for (const url of ["/", "/help", "/w/home/apps/people", "/w/home/apps/people/report.v2/notes"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.equal(answer.statusCode, 200, url);
    assert.match(answer.headers["content-type"], /^text\/html/u, url);
    assert.equal(answer.body, PAGE, url);
  }
});

test("built files are served, and a path that names a file is never the page", async (context) => {
  const app = await fallbackServer(context);
  const script = await app.inject({ method: "GET", url: "/assets/app-3f9a.js" });
  assert.equal(script.statusCode, 200);
  assert.equal(script.body, "export {};\n");
  assert.equal((await app.inject({ method: "GET", url: "/robots.txt" })).statusCode, 200);
  // Relative path confusion: the page answered for a built file with more path after it, so the browser read the
  // page's relative references against the file's folder. Now each is a 404.
  for (const url of ["/assets/app-3f9a.js/jw33v/mv", "/assets/app-3f9a.css/x", "/assets", "/assets/missing", "/robots.txt/jw33v/mv", "/sitemap.xml/x", "/missing.js"]) {
    const answer = await app.inject({ method: "GET", url });
    assert.deepEqual([answer.statusCode, answer.json()], [404, { message: `Route GET:${url} not found`, error: "Not Found", statusCode: 404 }], url);
  }
});

test("API paths and other methods get the JSON 404, and without a build so do pages", async (context) => {
  const app = await fallbackServer(context);
  assert.deepEqual((await app.inject({ method: "GET", url: "/api/missing" })).json(), { message: "Route GET:/api/missing not found", error: "Not Found", statusCode: 404 });
  assert.deepEqual((await app.inject({ method: "POST", url: "/help" })).json(), { message: "Route POST:/help not found", error: "Not Found", statusCode: 404 });
  const unbuilt = await fallbackServer(context, { built: false });
  const answer = await unbuilt.inject({ method: "GET", url: "/help" });
  assert.deepEqual([answer.statusCode, answer.json()], [404, { error: "Frontend build is not available. Run `npm run build`." }]);
});

test("a built chunk goes as its Brotli copy to a browser that accepts it, else gzip's, with the same type and cache headers", async (context) => {
  const app = await fallbackServer(context);
  const raw = Buffer.byteLength(CHUNK);
  const plain = await app.inject({ method: "GET", url: "/assets/index-8c1e.js" });
  assert.equal(plain.headers["content-type"], "application/javascript; charset=utf-8");
  const brotli = await app.inject({ method: "GET", url: "/assets/index-8c1e.js", headers: { "accept-encoding": "gzip, deflate, br" } });
  assert.equal(brotli.statusCode, 200);
  assert.equal(brotli.headers["content-encoding"], "br");
  assert.equal(brotli.headers["content-type"], plain.headers["content-type"]);
  assert.equal(brotli.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(brotli.headers.vary, "accept-encoding");
  assert.equal(brotliDecompressSync(brotli.rawPayload).toString("utf8"), CHUNK);
  assert.ok(brotli.rawPayload.length * 10 < raw, `${brotli.rawPayload.length} bytes sent for a ${raw}-byte chunk`);
  const gzip = await app.inject({ method: "GET", url: "/assets/index-8c1e.js", headers: { "accept-encoding": "gzip" } });
  assert.equal(gzip.headers["content-encoding"], "gzip");
  assert.equal(gzip.headers["content-type"], plain.headers["content-type"]);
  assert.equal(gzip.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(gunzipSync(gzip.rawPayload).toString("utf8"), CHUNK);
  assert.ok(gzip.rawPayload.length * 10 < raw, `${gzip.rawPayload.length} bytes sent for a ${raw}-byte chunk`);
});

test("a built chunk goes as it is to a request that accepts no compression, and a file with no copy always does", async (context) => {
  const app = await fallbackServer(context);
  const plain = await app.inject({ method: "GET", url: "/assets/index-8c1e.js" });
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(plain.rawPayload.length, Buffer.byteLength(CHUNK));
  assert.equal(plain.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(plain.headers.vary, "accept-encoding");
  const small = await app.inject({ method: "GET", url: "/assets/app-3f9a.js", headers: { "accept-encoding": "br, gzip" } });
  assert.equal(small.headers["content-encoding"], undefined);
  assert.equal(small.body, "export {};\n");
});

test("the build compresses its hashed text files of a kilobyte or more, never its fonts, pictures or root files", async (context) => {
  assert.equal(compressible("assets/index-8c1e.js", 2048), true);
  assert.equal(compressible("assets/index-8c1e.css", 2048), true);
  assert.equal(compressible("assets/emscripten-module-uFzwHH0Y.wasm", 503130), true);
  assert.equal(compressible("assets/app-3f9a.js", 11), false);
  assert.equal(compressible("assets/roboto-flex-latin-wght-normal-n-dP9qr2.woff2", 34320), false);
  assert.equal(compressible("assets/logo-a1b2.png", 9000), false);
  assert.equal(compressible("sw.js", 4096), false);
  // Bytes that don't compress (a picture's, say, under another name) make copies no smaller than the file, so neither is
  // written and the file itself is sent.
  const folder = await mkdtemp(path.join(tmpdir(), "mercbot-precompress-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(path.join(folder, "random.js"), randomBytes(2048));
  assert.deepEqual(await precompressFile(path.join(folder, "random.js")), { raw: 2048, br: 0, gz: 0 });
  assert.deepEqual(await readdir(folder), ["random.js"]);
});
