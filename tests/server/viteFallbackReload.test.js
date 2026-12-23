import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createServer } from "vite";

// Development's bundled mode (the Preview, `VITE_BUNDLED_DEV=1`) answers a page asked for before the first build ends
// with Vite's "Bundling in progress" page, which reloads only when the server tells its live-update socket to. The
// page's script announces itself on connecting, as Vite's bundled client does:
// `{ type: "custom", event: "vite:client-connected", data: { clientId, fallback: true } }`; the server answers a page
// that connects after the build ended with `{ type: "full-reload", path: "*", ifFallback: true }` at once. Vite before
// 8.4.4 sent that reload once, to whoever was connected when the build ended, so a page whose socket arrived later,
// with another tab open, waited forever.
const FALLBACK_HEADING = "<h1>Bundling in progress</h1>";
// It guards Mercbot's Preview against a Vite whose fallback page never reloads (a dependency moved back past 8.4.4).
// Measured: the late page's reload arrives within a few milliseconds of its announcement. This is only a failure
// bound, never waited out by a passing run: it turns a missing reload into a failure naming the page, ahead of the
// test's own time limit.
const RELOAD_WAIT_MS = 2000;

function reloadOn(socket, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} got no full-reload within ${RELOAD_WAIT_MS} ms`)),
      RELOAD_WAIT_MS
    );
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(String(data));
      if (message.type !== "full-reload") return;
      clearTimeout(timer);
      resolve(message);
    });
  });
}

function openFallbackPage(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, "vite-hmr");
    socket.addEventListener("error", () => reject(new Error(`no live-update socket at ${url}`)), { once: true });
    socket.addEventListener("open", () => resolve(socket), { once: true });
  });
}

function announceFallback(socket, clientId) {
  socket.send(JSON.stringify({ type: "custom", event: "vite:client-connected", data: { clientId, fallback: true } }));
}

test("a Bundling in progress page that connects after the first build is reloaded, with another tab open",
  { timeout: 10_000 }, async (t) => { // Measured: 0.3 s.
    // Undone last first: the sockets, the server, then its folder.
    const undo = [];
    t.after(async () => {
      for (const step of undo.reverse()) await step();
    });
    const root = await mkdtemp(path.join(tmpdir(), "mercbot-vite-fallback-"));
    undo.push(() => rm(root, { recursive: true, force: true }));
    await writeFile(path.join(root, "index.html"),
      "<!doctype html><html><body><script type=\"module\" src=\"/main.js\"></script></body></html>\n");
    await writeFile(path.join(root, "main.js"), "document.body.append('ready');\n");

    // The first build waits for the test, so the first page is certainly asked for while it runs.
    let releaseBuild;
    const buildHeld = new Promise((resolve) => { releaseBuild = resolve; });
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      clearScreen: false,
      experimental: { bundledDev: true },
      server: { host: "127.0.0.1", port: 0 },
      plugins: [{
        name: "hold-first-build",
        async load(id) {
          if (id.endsWith("/main.js")) await buildHeld;
          return null;
        }
      }]
    });
    undo.push(() => server.close());
    await server.listen();
    const { port } = server.httpServer.address();
    const socketUrl = `ws://127.0.0.1:${port}/?token=${server.config.webSocketToken}`;

    const firstPage = await (await fetch(`http://127.0.0.1:${port}/index.html`, {
      headers: { "sec-fetch-dest": "document" }
    })).text();
    assert.ok(firstPage.includes(FALLBACK_HEADING), "A page asked for during the first build is the fallback page.");

    const openTab = await openFallbackPage(socketUrl);
    undo.push(() => openTab.close());
    const openTabReloaded = reloadOn(openTab, "the tab open during the build");
    announceFallback(openTab, "open-tab");
    releaseBuild();
    await openTabReloaded;

    const latePage = await openFallbackPage(socketUrl);
    undo.push(() => latePage.close());
    const latePageReloaded = reloadOn(latePage, "the page that connected after the build");
    announceFallback(latePage, "late-page");
    assert.deepEqual(await latePageReloaded, { type: "full-reload", path: "*", ifFallback: true });
  });
