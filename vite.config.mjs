import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import vuetify from "vite-plugin-vuetify";
import VueRouter from "vue-router/vite";
import { createJskitClientBootstrapPlugin } from "@jskit-ai/kernel/client/vite";
import { testConcurrency } from "@jskit-ai/jskit-catalog/test-budget";
import { firstLoadChunks } from "./server/lib/firstLoadChunks.js";
import { precompressBuild } from "./server/lib/precompress.js";
import { fromVitePage } from "./server/lib/vitePage.js";
import { workerRelease } from "./server/lib/workerRelease.js";

// Vitest keeps each transformed module on disk between runs, keyed by the file's own content (fsModuleCache). A
// component whose linked file (`<style scoped src="./X.css">`) changed is still the same .vue file: served from the
// cache, plugin-vue never parses it in that run, so the changed style, transformed afresh, finds no component to belong
// to ("Cannot read properties of undefined (reading 'scoped')"). So a component's key carries its linked files too.
function linkedFilesInModuleCacheKey() {
  const contentOf = (url) => {
    try {
      return readFileSync(url, "utf8");
    } catch {
      return "missing";
    }
  };
  return {
    name: "mercbot-linked-files-in-module-cache-key",
    configureVitest({ defineCacheKeyGenerator }) {
      defineCacheKeyGenerator(({ id, sourceCode }) => {
        if (!id.endsWith(".vue")) return "";
        const linked = [...String(sourceCode).matchAll(/<(?:style|script|template)\b[^>]*\bsrc="([^"]+)"/gu)].map(([, src]) => src);
        return linked.map((src) => `${src}\0${contentOf(new URL(src, pathToFileURL(id)))}`).join("\0");
      });
    }
  };
}

const configuredDevPort = Number.parseInt(String(process.env.VITE_DEV_PORT || "").trim(), 10);
const devPort = Number.isInteger(configuredDevPort) && configuredDevPort > 0 ? configuredDevPort : 3001;
const apiProxyTarget = String(process.env.VITE_API_PROXY_TARGET || "").trim() || "http://localhost:3001";
const clientEntry = (() => {
  const normalized = String(process.env.VITE_CLIENT_ENTRY || "").trim();
  if (!normalized) {
    return "/src/main.js";
  }
  if (normalized.startsWith("/")) {
    return normalized;
  }
  if (normalized.startsWith("src/")) {
    return `/${normalized}`;
  }
  return `/src/${normalized}`;
})();

// Version details for the About dialog.
const appVersion = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;

// Mercbot's API takes anything that changes something, and every websocket, only from Mercbot's own page (its Origin,
// packages/single-user's gate). In development the page is Vite's, at Vite's address, so what Vite hands the API from
// its own page goes as from the API's own address. Every proxied path is covered, the packages' (Socket.IO) included.
function ownPageThroughVite(target) {
  const apiOrigin = new URL(target).origin;
  const fromApiOrigin = (proxyRequest, request) => {
    if (fromVitePage(request.headers.origin, request.headers.host)) proxyRequest.setHeader("origin", apiOrigin);
  };
  return {
    name: "mercbot-own-page-through-vite",
    apply: "serve",
    enforce: "post",
    config(config) {
      for (const entry of Object.values(config.server?.proxy || {})) {
        const configure = entry.configure;
        entry.configure = (proxy, options) => {
          configure?.(proxy, options);
          proxy.on("proxyReq", fromApiOrigin);
          proxy.on("proxyReqWs", fromApiOrigin);
        };
      }
    }
  };
}

// A reproducible build (SOURCE_DATE_EPOCH, reproducible-builds.org: Nix sets it) is dated by its sources, so building
// the same sources again gives the same files; any other build by its own time. About shows it.
const builtAt = new Date(process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now());

/** The Vite plugin that leaves the web's service worker out of a phone app's build (Vite's `mobile` mode). */
function noServiceWorkerInApp() {
  let appOutDir = "";
  return {
    name: "mercbot-no-service-worker-in-app",
    apply: "build",
    configResolved(config) {
      appOutDir = config.mode === "mobile" ? path.resolve(config.root, config.build.outDir) : "";
    },
    closeBundle() {
      if (!appOutDir) return;
      for (const file of ["sw.js", "sw.js.br", "sw.js.gz"]) rmSync(path.join(appOutDir, file), { force: true });
    }
  };
}

export default defineConfig({
  // Files served as they are at the site's root (D-133): the app's manifest, icons, service worker and offline page.
  publicDir: "src/public",
  // The development launcher (bin/develop.js: Preview and the test target) serves the app as a
  // bundle instead of ~700 separate modules (Vite 8.1+), so a page through the Preview proxy loads
  // in a few requests rather than hundreds of round trips. Plain `vite` keeps the usual mode.
  experimental: { bundledDev: process.env.VITE_BUNDLED_DEV === "1" },
  define: {
    __MERCBOT_VERSION__: JSON.stringify(appVersion),
    __MERCBOT_BUILT_AT__: JSON.stringify(builtAt.toISOString())
  },
  // What every page loads first comes in five files, not one per set of pages sharing it (server/lib/firstLoadChunks.js).
  build: {
    rolldownOptions: {
      output: { codeSplitting: firstLoadChunks }
    }
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url))
    }
  },
  plugins: [
    createJskitClientBootstrapPlugin({
      proxyTarget: apiProxyTarget
    }),
    VueRouter({
      routesFolder: "src/pages",
      dts: "types/typed-router.d.ts",
      nestedChildren: false
    }),
    vue(),
    vuetify({
      autoImport: true
    }),
    // A phone app's bundled screens (`jskit build --mobile`, Vite's `mobile` mode) take no service worker: the web's
    // (src/public/sw.js, D-133) would serve stale screens there, and the app's notifications are the device's own.
    noServiceWorkerInApp(),
    // Development pages carry no client build id (JSKIT compares it with the last production build
    // to offer a reload after an update); bundled dev mode would otherwise stamp one on and every
    // page would offer a pointless reload.
    {
      name: "mercbot-no-dev-build-id",
      apply: "serve",
      transformIndexHtml: {
        order: "post",
        handler: (html) => String(html || "").replace(/<meta name="jskit-client-build"[^>]*>\s*/gu, "")
      }
    },
    {
      name: "jskit-client-entry",
      transformIndexHtml(source) {
        return String(source || "")
          .replace(/\/src\/%VITE_CLIENT_ENTRY%/g, clientEntry)
          .replace(/\/src\/main\.js/g, clientEntry);
      }
    },
    ownPageThroughVite(apiProxyTarget),
    // The service worker names its built files' cache by the release (src/public/sw.js, D-133).
    workerRelease(),
    // A Brotli and a gzip copy beside each built file worth it, which the server sends when the browser accepts one.
    precompressBuild(),
    linkedFilesInModuleCacheKey()
  ],
  test: {
    include: ["tests/client/**/*.vitest.js"],
    // The viewer's locale and time zone are en-US and UTC in every run, whatever the host's (tests/client/viewerDefaults.js),
    // no test reaches past this machine and the test database (tests/client/networkGuard.js), and a stream opens without
    // asking a server for its ticket (tests/client/streamTickets.js).
    setupFiles: ["tests/client/viewerDefaults.js", "tests/client/networkGuard.js", "tests/client/streamTickets.js"],
    // As many test files at once as the machine's test budget allows.
    maxWorkers: testConcurrency(),
    // Node's own localStorage stays off: the tests that need one set their own, and Node's warns in every worker that it
    // has no file to keep it in.
    execArgv: ["--no-experimental-webstorage"],
    // Vuetify's components import their CSS, and JSKIT shell-web's UI kit (`@jskit-ai/shell-web/client/ui`) its own
    // components, so a test that renders one or provides the kit takes them through Vite; and JSKIT http-web's client
    // (`serverUrl()` and the network helpers), whose index brings its own components.
    server: { deps: { inline: ["vuetify", "@jskit-ai/shell-web", "@jskit-ai/http-web"] } }
  },
  // Pre-bundled at startup, including what screens load lazily (charts, spreadsheets, the formula
  // functions' sandbox), so a first visit never stops to bundle a dependency and reload the page.
  optimizeDeps: {
    include: [
      "vuetify/components/**",
      "vuetify/directives/**",
      "chart.js",
      "vue-chartjs",
      "quickjs-emscripten-core",
      "@jitl/quickjs-wasmfile-release-sync",
      "read-excel-file/browser",
      "write-excel-file/browser",
      "csv-parse/browser/esm/sync",
      "csv-stringify/browser/esm/sync"
    ],
    entries: [
      "index.html",
      "src/**/*.{js,ts,vue}"
    ]
  },
  server: {
    port: devPort,
    // Runtime data (bots' computers and files) and test output change all the time and are never
    // source: watching them only sends the browser a stream of pointless change events.
    watch: {
      ignored: ["**/.data/**", "**/.data-test/**", "**/.artifacts/**", "**/test-results/**"]
    },
    warmup: {
      clientFiles: [clientEntry.slice(1)]
    },
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
        ws: true
      },
      // `mercbot open`'s address, which opens Mercbot with its key.
      "^/open(?:\\?|$)": {
        target: apiProxyTarget,
        changeOrigin: true
      }
    }
  }
});
