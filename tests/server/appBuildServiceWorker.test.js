import assert from "node:assert/strict";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { noServiceWorkerInApp } from "../../server/lib/workerRelease.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A phone app's bundled screens (`jskit build --mobile`, Vite's `mobile` mode) take no service worker: the web's
// (src/public/sw.js, D-133) would serve stale screens there. Any other build keeps it (vite.config.mjs).

/** A build's output folder as Vite leaves it, `dist` under the root: the page, a chunk and the worker with its copies and extensions. */
async function built(context) {
  const root = await tempFolder(context, "mercbot-app-build-");
  const outDir = path.join(root, "dist");
  await mkdir(path.join(outDir, "assets"), { recursive: true });
  for (const file of ["index.html", "assets/index-8c1eD4f0.js", "sw.js", "sw.js.br", "sw.js.gz", "sw-extensions.js", "offline.html"]) {
    await writeFile(path.join(outDir, file), `${file}\n`);
  }
  return { root, outDir };
}

/** The build in `mode`, as Vite runs the plugin: its resolved config, then the bundle's close. */
async function build(root, mode) {
  const plugin = noServiceWorkerInApp();
  plugin.configResolved({ mode, root, build: { outDir: "dist" } });
  await plugin.closeBundle();
}

test("a phone app's build leaves out the service worker, its compressed copies and the extensions it imports", async (context) => {
  const { root, outDir } = await built(context);
  await build(root, "mobile");
  assert.deepEqual((await readdir(outDir)).sort(), ["assets", "index.html", "offline.html"]);
  assert.deepEqual(await readdir(path.join(outDir, "assets")), ["index-8c1eD4f0.js"]);
});

test("the web's build keeps the service worker and its compressed copies", async (context) => {
  const { root, outDir } = await built(context);
  await build(root, "production");
  assert.deepEqual((await readdir(outDir)).sort(), ["assets", "index.html", "offline.html", "sw-extensions.js", "sw.js", "sw.js.br", "sw.js.gz"]);
});

test("a phone app's build with no service worker built finishes all the same", async (context) => {
  const root = await tempFolder(context, "mercbot-app-build-");
  await mkdir(path.join(root, "dist"));
  await writeFile(path.join(root, "dist", "index.html"), "index.html\n");
  await build(root, "mobile");
  assert.deepEqual(await readdir(path.join(root, "dist")), ["index.html"]);
});

test("the service worker is left out only by a build, never while Vite serves", () => {
  const plugin = noServiceWorkerInApp();
  assert.deepEqual([plugin.name, plugin.apply], ["mercbot-no-service-worker-in-app", "build"]);
});
