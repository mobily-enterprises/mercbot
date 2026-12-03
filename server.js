import Fastify from "fastify";
import SerializerSelector from "@fastify/fast-json-stringify-compiler";
import { createCachedResponseSerializerFactory, resolveTrustedProxies } from "@jskit-ai/kernel/server/http";
import fastifyStatic from "@fastify/static";
import { registerHealth } from "./server/lib/health.js";
import { buildLoggerOptions } from "./server/lib/loggerOptions.js";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  createInstalledRuntime,
  registerSurfaceRequestConstraint,
  resolveRuntimeProfileFromSurface
} from "@jskit-ai/kernel/server/platform";
import { loadAppConfigFromAppRoot } from "@jskit-ai/kernel/server/support";
import { API_BASE_PATH, matchesPathPrefix, normalizePathname, toRequestPathname } from "@jskit-ai/kernel/shared/surface/paths";
import { missingKeyLines } from "@local/account/keys";
import { checkAiSettings } from "@local/account/model";
import { SERVER_ROLE, checkServerRole } from "@local/account/server-role";
import { checkSingleUserHost, singleUserServer } from "@local/single-user/gate";
import { loadKey } from "@local/single-user/key";
import { checkPublicUrl, resolveRuntimeEnv } from "./server/lib/runtimeEnv.js";
import { surfaceRuntime } from "./server/lib/surfaceRuntime.js";

/** @typedef {import("@jskit-ai/kernel/server/types").RuntimeEnv} RuntimeEnv */

const SPA_INDEX_FILE = "index.html";
const BUILT_FILE = Object.freeze({ maxAge: 365 * 24 * 60 * 60 * 1000, immutable: true });
const STATIC_GLOBAL_UI_PATHS = Object.freeze([
  "/assets",
  "/favicon.svg",
  "/favicon.ico",
  "/robots.txt",
  "/manifest.webmanifest",
  "/sw.js",
  "/offline.html",
  "/offline.js",
  "/app-icons",
  "/app-screens"
]);

function isApiPath(pathname) {
  return matchesPathPrefix(pathname, API_BASE_PATH);
}

function hasFileExtension(pathname) {
  return path.extname(normalizePathname(pathname)) !== "";
}

/**
 * Whether a path names a file rather than a page: one with an extension, anything under /assets/ (Vite's built files)
 * and anything below a root file such as /robots.txt. No page route starts there, so such a path is a built file or a
 * 404, never the page: the page sent for /assets/app.js/x would load its own relative references from the wrong place
 * (relative path confusion).
 * @param {string} pathname
 */
function namesFile(pathname) {
  const [first = ""] = normalizePathname(pathname).replace(/^\/+/u, "").split("/");
  return hasFileExtension(pathname) || first === "assets" || path.extname(first) !== "";
}

function buildGlobalUiPaths(runtimeGlobalUiPaths) {
  const paths = new Set(runtimeGlobalUiPaths);
  for (const staticPath of STATIC_GLOBAL_UI_PATHS) {
    paths.add(staticPath);
  }
  return [...paths];
}

function toStaticFilePath(pathname) {
  const normalizedPathname = normalizePathname(pathname);
  const relativePath = normalizedPathname.replace(/^\/+/, "");
  if (!relativePath || relativePath.endsWith("/")) {
    return "";
  }

  const normalizedRelativePath = path.posix.normalize(relativePath);
  if (
    !normalizedRelativePath ||
    normalizedRelativePath === "." ||
    normalizedRelativePath === ".." ||
    normalizedRelativePath.startsWith("../") ||
    normalizedRelativePath.includes("/../")
  ) {
    return "";
  }

  return normalizedRelativePath;
}

/** The built page, or "" when there is none. */
function readSpaDocument(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}

function canServeStaticFile(distRoot, relativePath) {
  if (!distRoot || !relativePath) {
    return false;
  }

  const normalizedDistRoot = path.resolve(distRoot);
  const resolvedPath = path.resolve(normalizedDistRoot, relativePath);
  if (!(resolvedPath === normalizedDistRoot || resolvedPath.startsWith(`${normalizedDistRoot}${path.sep}`))) {
    return false;
  }

  // A file only: /assets names the folder, which is no file to send.
  return statSync(resolvedPath, { throwIfNoEntry: false })?.isFile() === true;
}

// What a computers server answers (D-131): its health, the work other servers pass to the computers it runs, and its
// own rclone asking for a Google Drive home's keys (driveTokenRoute.js, D-80). Their screens and browsers come in as
// WebSocket upgrades, which no route takes (vncBridge.js, cdpBridge.js).
const COMPUTERS_REQUESTS = new Set(["GET /api/health", "HEAD /api/health", "POST /api/internal/computer", "POST /api/files/drive-token"]);

/** The 404 every other route gets. */
function notFound(reply, method, pathname) {
  return reply.code(404).send({
    message: `Route ${method}:${pathname} not found`,
    error: "Not Found",
    statusCode: 404
  });
}

/**
 * What answers a request no route took: a 404 for an API path or a method other than GET and HEAD; a built file, or a
 * 404, for a path that names a file (namesFile); otherwise the page, which the client routes. Without a web build
 * (no `spaDocument`) the page paths are 404s too.
 * @param {{ distRoot: string, spaDocument: string }} build
 */
function pageFallback({ distRoot, spaDocument }) {
  const hasWebBuild = Boolean(spaDocument);
  return async (request, reply) => {
    const pathname = toRequestPathname(request?.url);
    const method = String(request?.method || "GET").trim().toUpperCase();
    if (isApiPath(pathname) || (method !== "GET" && method !== "HEAD")) {
      return notFound(reply, method, pathname);
    }
    if (namesFile(pathname)) {
      const staticFilePath = toStaticFilePath(pathname);
      if (hasWebBuild && staticFilePath && canServeStaticFile(distRoot, staticFilePath)) {
        // Vite names every built file in assets/ by its content's hash, so a browser may keep it for
        // good: a page load then asks for none of them again (each was a request answered "304 Not
        // Modified" before, about 140 a load). Everything else, the page included, is asked for anew.
        return staticFilePath.startsWith("assets/") ? reply.sendFile(staticFilePath, BUILT_FILE) : reply.sendFile(staticFilePath);
      }
      return notFound(reply, method, pathname);
    }
    if (!hasWebBuild) {
      return reply.code(404).send({
        error: "Frontend build is not available. Run `npm run build`."
      });
    }
    return reply.type("text/html; charset=utf-8").send(spaDocument);
  };
}

/**
 * The web build, as the answer to what no route takes (pageFallback): its built files, each sent as the Brotli or gzip
 * copy the build wrote beside it (server/lib/precompress.js) when the request accepts one, else as it is, with the same
 * type and cache headers either way and `Vary: accept-encoding`; and the page.
 * @param {import("fastify").FastifyInstance} app
 * @param {{ distRoot: string, spaDocument: string }} build
 */
async function serveBuild(app, { distRoot, spaDocument }) {
  if (spaDocument) {
    await app.register(fastifyStatic, { root: distRoot, index: false, serve: false, preCompressed: true });
  }
  app.setNotFoundHandler(pageFallback({ distRoot, spaDocument }));
}

/**
 * The proxies whose X-Forwarded-For the server believes, for Fastify's `trustProxy`: TRUSTED_PROXIES (addresses,
 * ranges, or loopback, linklocal and uniquelocal), else a proxy on this computer only. Behind a load balancer every
 * request comes from the balancer, so without its addresses here each visitor would have the balancer's address, and
 * the sign-in limits, which count by address, would refuse almost everyone once a few had tried.
 * @param {RuntimeEnv} runtimeEnv
 */
function trustedProxies(runtimeEnv) {
  return resolveTrustedProxies(runtimeEnv);
}

/**
 * The Fastify server with Mercbot's JSKIT runtime installed, for the environment given, and the `providers` of
 * `settings.providers` beside the installed packages' (a test's probe of the runtime it built). It is one person's own
 * copy, behind the single-user gate, unless `settings.gate` is false (seam S1: a copy built on Mercbot that serves many
 * people). It is a server in `settings.role` (D-131), `web` unless given, which it sets as MERCBOT_SERVER_ROLE for the
 * features: a computers server answers only its health and the work other servers pass to its computers, serves no
 * pages, and its features claim none of the work web servers share.
 * @param {{ runtimeEnv: RuntimeEnv, providers: object[], gate?: boolean, role?: string }} settings
 */
async function createServerWith({ runtimeEnv: givenEnv, providers, gate = true, role = "web" }) {
  const serverRole = checkServerRole(role);
  const runtimeEnv = { ...givenEnv, [SERVER_ROLE]: serverRole };
  // A person's own copy (D-81) listens on loopback only, and checks every request and websocket for its key before
  // anything else sees it.
  if (gate) checkSingleUserHost(runtimeEnv);
  const app = Fastify({
    ...(gate ? { serverFactory: singleUserServer(loadKey(runtimeEnv)) } : {}),
    trustProxy: trustedProxies(runtimeEnv),
    logger: buildLoggerOptions(runtimeEnv),
    schemaController: {
      compilersFactory: {
        buildSerializer: createCachedResponseSerializerFactory(SerializerSelector())
      }
    },
    ajv: {
      customOptions: {
        allowUnionTypes: true
      }
    }
  });

  if (serverRole === "computers") {
    app.addHook("onRequest", async (request, reply) => {
      const pathname = toRequestPathname(request.url);
      if (!COMPUTERS_REQUESTS.has(`${request.method} ${pathname}`)) return notFound(reply, request.method, pathname);
    });
  }

  registerHealth(app);

  const appRoot = path.resolve(process.cwd());
  const distRoot = path.resolve(appRoot, "dist");
  // Read once: a build running beside this start (the browser suite seeds its fixtures meanwhile)
  // can empty dist between a check and a read. No page there means no web build. A computers server has none.
  const spaDocument = serverRole === "web" ? readSpaDocument(path.resolve(distRoot, SPA_INDEX_FILE)) : "";
  const hasWebBuild = Boolean(spaDocument);
  const runtime = await createInstalledRuntime({
    appRoot,
    profile: resolveRuntimeProfileFromSurface({
      surfaceRuntime,
      serverSurface: runtimeEnv.SERVER_SURFACE
    }),
    config: await loadAppConfigFromAppRoot({ appRoot }),
    env: runtimeEnv,
    logger: app.log,
    fastify: app,
    providers
  });

  registerSurfaceRequestConstraint({
    fastify: app,
    surfaceRuntime,
    serverSurface: runtimeEnv.SERVER_SURFACE,
    globalUiPaths: buildGlobalUiPaths(runtime.globalUiPaths)
  });

  if (!hasWebBuild && serverRole === "web") {
    app.log.warn("Frontend build not found (dist/index.html). Page routes will return 404 until `npm run build`.");
  }
  await serveBuild(app, { distRoot, spaDocument });

  app.log.info(
    {
      role: serverRole,
      surface: surfaceRuntime.normalizeSurfaceMode(runtimeEnv.SERVER_SURFACE),
      providerPackages: runtime.providerPackageOrder,
      packageOrder: runtime.packageOrder,
      capabilities: runtime.diagnostics.capabilityIds
    },
    "Started JSKIT installed runtime."
  );

  return app;
}

/**
 * The Fastify server with Mercbot's JSKIT runtime installed, for the environment given, behind the single-user gate
 * unless `settings.gate` is false, in `settings.role`, `web` unless given (createServerWith).
 * @param {{ runtimeEnv: RuntimeEnv, gate?: boolean, role?: string }} settings
 */
function createServer({ runtimeEnv, gate, role }) {
  return createServerWith({ runtimeEnv, providers: [], gate, role });
}

/**
 * Starts the server on the host and port given, else on the environment's HOST and PORT. It refuses to start, saying
 * which setting to fix, with a public address in staging or production that isn't https (D-65; http on loopback only
 * while it listens on loopback), with a kind of AI naming a provider it doesn't accept (D-72), or, behind the
 * single-user gate, listening anywhere but loopback (D-81), or without `options.role`, the server's role (D-131): `web`,
 * or `computers` for a server that runs only bots' computers for the others. A key its role uses and it isn't given
 * leaves that feature off: the log says so, one line a key (keys.js). The gate is on unless `options.gate` is false
 * (seam S1): a copy built on Mercbot that serves many people passes `gate: false`.
 * @param {{ host?: string, port?: number, gate?: boolean, role?: string }} [options]
 */
async function startServer({ host, port, gate, role } = {}) {
  const runtimeEnv = resolveRuntimeEnv();
  const listenHost = host || runtimeEnv.HOST;
  checkPublicUrl({ ...runtimeEnv, HOST: listenHost });
  checkAiSettings(runtimeEnv);
  const serverRole = checkServerRole(role);
  const listenPort = port ?? Number(runtimeEnv.PORT);
  const serverEnv = { ...runtimeEnv, HOST: listenHost, PORT: String(listenPort), [SERVER_ROLE]: serverRole };
  const app = await createServer({ runtimeEnv: serverEnv, gate, role: serverRole });
  for (const line of missingKeyLines(serverEnv)) app.log.warn(line);
  await app.listen({ port: listenPort, host: listenHost });
  return app;
}

// A machine can be taken away at any time (D-19). On SIGTERM or SIGINT the server drains: it closes live connections
// so pages reconnect elsewhere and saves every bot's browser while requests in progress finish, then stops taking new
// connections and hands back routine runs. It gives up after 25 seconds, inside the usual 30 seconds a platform allows.
const DRAIN_MS = 25000;

/**
 * Mercbot's server as `npm start` runs it (bin/server.js): started as startServer starts it, with `options.gate` and
 * `options.role`, and drained on SIGTERM or SIGINT. A failed start, one without a role among them, is reported and sets
 * the exit code.
 * @param {{ gate?: boolean, role?: string }} [options]
 */
async function serve({ gate, role } = {}) {
  try {
    const app = await startServer({ gate, role });
    let closing = false;
    const drain = async (signal) => {
      if (closing) return;
      closing = true;
      app.log.info({ signal }, "Draining before shutdown.");
      setTimeout(() => {
        console.error("Shutdown took too long; exiting.");
        process.exit(1);
      }, DRAIN_MS).unref();
      try {
        await app.close();
        process.exit(0);
      } catch (error) {
        console.error("Shutdown failed:", error);
        process.exit(1);
      }
    };
    process.once("SIGTERM", () => drain("SIGTERM"));
    process.once("SIGINT", () => drain("SIGINT"));
  } catch (error) {
    reportStartFailure(error);
    process.exitCode = 1;
  }
}

/**
 * A failed start, as the person reads it in the start's output or the service's journal (`mercbot start` points there):
 * first why, in the failure's own words, which for each of Mercbot's refusals says what to set; then where it failed,
 * for whoever looks into it, without saying why a second time.
 * @param {unknown} error
 */
function reportStartFailure(error) {
  const why = error instanceof Error ? error.message : String(error);
  console.error(`Mercbot couldn't start: ${why}`);
  const where = String(error instanceof Error ? error.stack : "").split("\n").filter((line) => /^\s+at /u.test(line));
  if (where.length) console.error(where.join("\n"));
  if (error instanceof Error && error.cause) console.error("Its cause:", error.cause);
}

export { createServer, createServerWith, pageFallback, serve, serveBuild, startServer, trustedProxies };
