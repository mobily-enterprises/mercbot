import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import vuetify from "vite-plugin-vuetify";
import VueRouter from "vue-router/vite";
import { createJskitClientBootstrapPlugin } from "@jskit-ai/kernel/client/vite";
import { testConcurrency } from "@jskit-ai/jskit-catalog/test-budget";
import { firstLoadChunks } from "./server/lib/firstLoadChunks.js";
import { precompressBuild } from "./server/lib/precompress.js";
import { ownPageThroughVite } from "./server/lib/vitePage.js";
import { noServiceWorkerInApp, workerRelease } from "./server/lib/workerRelease.js";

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

// A reproducible build (SOURCE_DATE_EPOCH, reproducible-builds.org: Nix sets it) is dated by its sources, so building
// the same sources again gives the same files; any other build by its own time. About shows it.
const builtAt = new Date(process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now());

export default defineConfig({
  // Files served as they are at the site's root (D-133): the app's manifest, icons, service worker and offline page.
  publicDir: "src/public",
  // The development launcher (bin/develop.js, the Preview) serves the app as a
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
    // What Vite's own page sends goes to the API as from the API's own address (server/lib/vitePage.js).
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
    // Each test file still runs in a world of its own, a fresh VM context with its own globals and modules, but inside a
    // worker process that stays for the next file, rather than a new process a file (`forks`): starting one, and loading
    // what it shares with every file, was most of a file's time. Node's own modules (fs, net) are the process's, shared
    // by every context, so an error they throw is not an `instanceof` the context's Error. A worker that grows past
    // 2 GiB is replaced, as a VM context's modules stay in memory until then (every third file, 232, peaked at
    // 860 MiB). Not `threads`: a thread can't change the time zone, which tests/client/fieldValues.vitest.js and
    // templateBadge.vitest.js do.
    pool: "vmForks",
    vmMemoryLimit: "2GiB",
    // Coarse bounds, which only something clearly broken trips (README, "Check changes"): a test has Vitest's own 5 s, and
    // the whole run 10 minutes, past which it stops naming the files still running. A file's own work is small; most of
    // its time was loading what it tests. Every third file (232 of 694) at one worker on one CPU, as the final check
    // runs them, took 338.7 s with a process a file and 134.8 s in VM contexts, with Vuetify pre-bundled (deps, below)
    // and the setup files loading only what they use (15 Dec 2026). The run ends with its ten slowest files and tests
    // (tools/clientRunReport.mjs).
    testTimeout: 5_000,
    // Every global a test stubs (vi.stubGlobal: a window, fetch, localStorage) is restored before the next test starts,
    // so no test sees another's; a global a whole file stands in is stubbed again before each (tests/client/fileGlobals.js).
    unstubGlobals: true,
    reporters: ["default", ["./tools/clientRunReport.mjs", { boundMs: 10 * 60_000 }]],
    // Node's own localStorage stays off: the tests that need one set their own, and Node's warns in every worker that it
    // has no file to keep it in.
    execArgv: ["--no-experimental-webstorage"],
    // Vuetify's components import their CSS, and JSKIT shell-web's UI kit (`@jskit-ai/shell-web/client/ui`) its own
    // components, so a test that renders one or provides the kit takes them through Vite; and JSKIT http-web's client
    // (`serverUrl()` and the network helpers), whose index brings its own components.
    server: { deps: { inline: ["vuetify", "@jskit-ai/shell-web", "@jskit-ai/http-web"] } },
    // Vuetify is some 630 modules, which Vite's module runner evaluated one by one in every test file's worker: about a
    // second a file, most of a run. Vitest's dependency optimizer bundles them once a run, and a file loads the bundle
    // in a few hundred milliseconds. The bundle leaves out the components' CSS (empty), as the tests draw no styles
    // (tests/client/componentStyles.js reads them from the source); a vi.mock of a Vuetify entry still replaces it.
    deps: {
      optimizer: {
        ssr: {
          enabled: true,
          include: ["vuetify", "vuetify/components", "vuetify/components/**", "vuetify/directives", "vuetify/directives/**"],
          extensions: [".css"],
          rolldownOptions: { moduleTypes: { ".css": "empty" } }
        }
      }
    }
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
      },
      // What the server answers under /.well-known (the phone apps' app links; a copy's own files there).
      "/.well-known/": {
        target: apiProxyTarget,
        changeOrigin: true
      }
    }
  }
});
