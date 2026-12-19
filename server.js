import Fastify from "fastify";
import SerializerSelector from "@fastify/fast-json-stringify-compiler";
import { createCachedResponseSerializerFactory, resolveTrustedProxies } from "@jskit-ai/kernel/server/http";
import fastifyStatic from "@fastify/static";
import { registerHealth } from "./server/lib/health.js";
import { buildLoggerOptions } from "./server/lib/loggerOptions.js";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import {
  createInstalledRuntime,
  registerSurfaceRequestConstraint,
  resolveRuntimeProfileFromSurface
} from "@jskit-ai/kernel/server/platform";
import { loadAppConfigFromAppRoot } from "@jskit-ai/kernel/server/support";
import { appEnvironment, stagingReachesRealPeople, withAppEnvironmentMeta } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { API_BASE_PATH, matchesPathPrefix, normalizePathname, toRequestPathname } from "@jskit-ai/kernel/shared/surface/paths";
import { missingKeyLines } from "@local/account/keys";
import { checkAiSettings } from "@local/account/model";
import { withPushKeys } from "@local/account/push-keys";
import { SERVER_ROLE, checkServerRole } from "@local/account/server-role";
import { checkSingleUserHost, singleUserServer } from "@local/single-user/gate";
import { loadKey } from "@local/single-user/key";
import { failureEntry, failureRef, registerFailureReferences } from "@local/account/failures";
import { checkPublicUrl, listenSocketOf, resolveRuntimeEnv } from "./server/lib/runtimeEnv.js";
import { surfaceRuntime } from "./server/lib/surfaceRuntime.js";

/** @typedef {import("@jskit-ai/kernel/server/types").RuntimeEnv} RuntimeEnv */

const SPA_INDEX_FILE = "index.html";
// Vite names each built file under assets/ after its content (`index-BxY3kz9a.js`), so a browser may keep one for good:
// a new build references new names. The page and every other file are checked anew on every load (CHECKED_FILE).
const HASHED_ASSET = /^assets\/(?:.+\/)?[^/]+-[\w-]{8}\.[a-z0-9]+$/u;
const HASHED_ASSET_CACHE = Object.freeze({ maxAge: 365 * 24 * 60 * 60 * 1000, immutable: true });
// A file not named by its content: its own headers (checkedFile), none of fastify-static's. Its date says nothing: a
// reproducible build dates every file alike (SOURCE_DATE_EPOCH, 1970), so fastify-static's validator (size and date)
// called the next release's service worker, the same length, unchanged.
const CHECKED_FILE = Object.freeze({ cacheControl: false, etag: false, lastModified: false });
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

/**
 * Whether a path names a file rather than a page: one with an extension, anything under /assets/ (Vite's built files)
 * and anything below a root file such as /robots.txt. No page route starts there, so such a path is a built file or a
 * 404, never the page: the page sent for /assets/app.js/x would load its own relative references from the wrong place
 * (relative path confusion).
 * @param {string} pathname
 */
function namesFile(pathname) {
  const normalized = normalizePathname(pathname);
  const [first = ""] = normalized.replace(/^\/+/u, "").split("/");
  return path.extname(normalized) !== "" || first === "assets" || path.extname(first) !== "";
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

/** A weak validator of `content`: the same bytes, sent compressed or not, always have it, and other bytes never. */
function contentTag(content) {
  return `W/"${createHash("sha256").update(content).digest("base64url").slice(0, 27)}"`;
}

/** Whether the request's If-None-Match names `tag`, so the browser's copy is current (RFC 9110 13.1.2, weak comparison). */
function holdsCurrent(request, tag) {
  const asked = String(request.headers["if-none-match"] || "");
  return asked.trim() === "*" || asked.split(",").some((one) => one.trim().replace(/^W\//u, "") === tag.replace(/^W\//u, ""));
}

/** The encoding to send to a request whose Accept-Encoding takes it (a `q` above 0): Brotli first, then gzip, else none. */
function acceptedEncoding(request) {
  const taken = new Map(String(request.headers["accept-encoding"] || "").split(",").map((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
    return [name, q ? Number(q.slice(2)) : 1];
  }));
  return ["br", "gzip"].find((encoding) => (taken.get(encoding) ?? taken.get("*") ?? 0) > 0) || "";
}

/**
 * The page as every page path answers it: its text with the app environment's meta tag, a validator of that, and its
 * Brotli and gzip copies, made once, as the page is read once. JSKIT's onSend hook (createInstalledRuntime's
 * registerAppEnvironmentPage) puts that tag in every HTML page sent as text or bytes, reading them as text first, which
 * garbles a compressed page (Chromium: ERR_CONTENT_DECODING_FAILED): the page takes its tag here, before it is
 * compressed and given its validator, and goes as a stream (sendPage), which the hook leaves alone.
 * @param {string} spaDocument
 * @param {RuntimeEnv} env
 */
function pageAnswer(spaDocument, env) {
  const tagged = withAppEnvironmentMeta(spaDocument, appEnvironment(env), { reachesRealPeople: stagingReachesRealPeople(env) });
  const body = Buffer.from(tagged, "utf8");
  const brotli = brotliCompressSync(body, {
    params: { [zlibConstants.BROTLI_PARAM_QUALITY]: zlibConstants.BROTLI_MAX_QUALITY, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: body.length }
  });
  const gzip = gzipSync(body, { level: zlibConstants.Z_BEST_COMPRESSION });
  return { tag: contentTag(body), bodies: { "": body, br: brotli.length < body.length ? brotli : body, gzip: gzip.length < body.length ? gzip : body } };
}

/**
 * Sends the page: checked anew on every load, "not modified" while the browser's copy is current, compressed if asked,
 * as a stream of its bytes with their length, which JSKIT's onSend hook leaves as they are (pageAnswer).
 */
function sendPage(request, reply, page) {
  reply.header("cache-control", "no-cache").header("etag", page.tag).header("vary", "accept-encoding");
  if (holdsCurrent(request, page.tag)) return reply.code(304).send();
  const encoding = acceptedEncoding(request);
  const body = page.bodies[encoding];
  if (encoding && body !== page.bodies[""]) reply.header("content-encoding", encoding);
  return reply.type("text/html; charset=utf-8").header("content-length", body.length).send(Readable.from([body]));
}

/**
 * The validator of each built file not named by its content, made from its bytes when first asked and again only once
 * the file changes on disk (its inode, size, or change or modification time).
 * @returns {(file: string) => string} the file's validator, "" for a file no longer there
 */
function fileTags() {
  const known = new Map();
  return (file) => {
    const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
    if (!stat) return "";
    const seen = `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    const kept = known.get(file);
    if (kept?.seen === seen) return kept.tag;
    const tag = contentTag(readFileSync(file));
    known.set(file, { seen, tag });
    return tag;
  };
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

/**
 * The 404 every other route gets: the same words for every request, naming neither its method nor its path (D-284), so
 * nothing a request sends is reflected back.
 */
const NOT_FOUND = Object.freeze({ message: "Not found.", error: "Not Found", statusCode: 404 });
function notFound(reply) {
  return reply.code(404).send(NOT_FOUND);
}

// What Fastify's router answers before any route or the 404 is chosen, in the same words for every request (D-284): an
// address that isn't a valid one (400), a parameter longer than the router takes (414), a route's constraint that
// failed (500). Fastify's own answers echo the path.
const FRAMEWORK_REFUSALS = Object.freeze({
  400: Object.freeze({ message: "Bad request.", error: "Bad Request", statusCode: 400 }),
  414: Object.freeze({ message: "The address is too long.", error: "URI Too Long", statusCode: 414 }),
  500: Object.freeze({ message: "Something went wrong.", error: "Internal Server Error", statusCode: 500 })
});

/**
 * Fastify's `frameworkErrors`: its router's refusals, each in FRAMEWORK_REFUSALS' words. Its router answers before any
 * hook runs, so its 500 is given its reference here, logged and recorded as every other unexpected failure (D-312).
 * @param {{ statusCode?: number, message?: string, stack?: string }} error
 * @param {import("fastify").FastifyRequest} request
 * @param {import("fastify").FastifyReply} reply
 */
function frameworkErrors(error, request, reply) {
  const refusal = FRAMEWORK_REFUSALS[error?.statusCode] || FRAMEWORK_REFUSALS[400];
  if (refusal.statusCode < 500) return reply.code(refusal.statusCode).send(refusal);
  const failure = failureEntry({
    ref: failureRef(), source: "server", status: 500, code: "", message: error?.message, stack: error?.stack, method: request.method
  });
  request.log.error({ err: error, ref: failure.ref, method: failure.method, status: 500 }, "Unexpected failure");
  request.server?.failures?.record(failure);
  return reply.code(500).header("x-mercbot-ref", failure.ref).send({ ...refusal, details: { ref: failure.ref } });
}

/**
 * What answers a request no route took: a 404 for an API path or a method other than GET and HEAD; a built file, or a
 * 404, for a path that names a file (namesFile); otherwise the page, which the client routes. Without a web build
 * (no `spaDocument`) the page paths are 404s too.
 * @param {{ distRoot: string, spaDocument: string, env: RuntimeEnv }} build
 */
function pageFallback({ distRoot, spaDocument, env }) {
  const hasWebBuild = Boolean(spaDocument);
  const page = hasWebBuild ? pageAnswer(spaDocument, env) : null;
  const tagOf = fileTags();
  return async (request, reply) => {
    const pathname = toRequestPathname(request?.url);
    const method = String(request?.method || "GET").trim().toUpperCase();
    if (matchesPathPrefix(pathname, API_BASE_PATH) || (method !== "GET" && method !== "HEAD")) {
      return notFound(reply);
    }
    if (namesFile(pathname)) {
      const staticFilePath = toStaticFilePath(pathname);
      if (hasWebBuild && staticFilePath && canServeStaticFile(distRoot, staticFilePath)) {
        // A file named by its content's hash is kept for good: a page load then asks for none of them again (each was a
        // request answered "304 Not Modified" before, about 140 a load). Every other file is asked for anew, and answered
        // "not modified" while its content is the browser's.
        // readable-check: allow server/web-build-cache - platform object: precompressed copies from server/lib/precompress.js; hashed files kept a year, immutable
        if (HASHED_ASSET.test(staticFilePath)) return reply.sendFile(staticFilePath, HASHED_ASSET_CACHE);
        const tag = tagOf(path.resolve(distRoot, staticFilePath));
        reply.header("cache-control", "no-cache");
        if (tag) reply.header("etag", tag);
        if (tag && holdsCurrent(request, tag)) return reply.code(304).header("vary", "accept-encoding").send();
        // readable-check: allow server/web-build-cache - platform object: a build-time ETag, since reproducible builds date every file alike
        return reply.sendFile(staticFilePath, CHECKED_FILE);
      }
      return notFound(reply);
    }
    if (!hasWebBuild) {
      return reply.code(404).send({
        error: "Frontend build is not available. Run `npm run build`."
      });
    }
    return sendPage(request, reply, page);
  };
}

/**
 * The web build, as the answer to what no route takes (pageFallback): its built files, each sent as the Brotli or gzip
 * copy the build wrote beside it (server/lib/precompress.js) when the request accepts one, else as it is, with the same
 * type and cache headers either way and `Vary: accept-encoding`; and the page, compressed as it is read.
 * @param {import("fastify").FastifyInstance} app
 * @param {{ distRoot: string, spaDocument: string, env: RuntimeEnv }} build the build, and the runtime environment
 *   the app's runtime was made with, whose meta tag the page carries
 */
async function serveBuild(app, { distRoot, spaDocument, env }) {
  if (spaDocument) {
    await app.register(fastifyStatic, { root: distRoot, index: false, serve: false, preCompressed: true });
  }
  app.setNotFoundHandler(pageFallback({ distRoot, spaDocument, env }));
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
 * `settings.providers` beside the installed packages' (a test's probe of the runtime it built, or its stand-in for a
 * capability: D-54). It is one person's own copy, behind the single-user gate, unless `settings.gate` is false (seam S1:
 * a copy built on Mercbot that serves many people). It is a server in `settings.role` (D-131), `web` unless given,
 * which it sets as MERCBOT_SERVER_ROLE for the features: a computers server answers only its health and the work other
 * servers pass to its computers, serves no pages, and its features claim none of the work web servers share.
 * @param {{ runtimeEnv: RuntimeEnv, providers: object[], gate?: boolean, role?: string }} settings
 */
async function createServerWith({ runtimeEnv: givenEnv, providers, gate = true, role = "web" }) {
  const serverRole = checkServerRole(role);
  // push-core's web push keys come from MERCBOT_PUSH_SECRET unless the copy sets its own (D-262).
  const runtimeEnv = withPushKeys({ ...givenEnv, [SERVER_ROLE]: serverRole });
  // A person's own copy (D-81) listens on loopback only, and checks every request and websocket for its key before
  // anything else sees it.
  if (gate) checkSingleUserHost(runtimeEnv);
  const app = Fastify({
    ...(gate ? { serverFactory: singleUserServer(loadKey(runtimeEnv), { port: Number(runtimeEnv.PORT) }) } : {}),
    trustProxy: trustedProxies(runtimeEnv),
    logger: buildLoggerOptions(runtimeEnv),
    frameworkErrors,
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
  // Every unexpected failure, on every route, answered with a reference and logged under it (D-312).
  registerFailureReferences(app);

  if (serverRole === "computers") {
    app.addHook("onRequest", async (request, reply) => {
      const pathname = toRequestPathname(request.url);
      if (!COMPUTERS_REQUESTS.has(`${request.method} ${pathname}`)) return notFound(reply);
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
    globalUiPaths: [...new Set([...(runtime.globalUiPaths || []), ...STATIC_GLOBAL_UI_PATHS])]
  });

  if (!hasWebBuild && serverRole === "web") {
    app.log.warn("Frontend build not found (dist/index.html). Page routes will return 404 until `npm run build`.");
  }
  await serveBuild(app, { distRoot, spaDocument, env: runtimeEnv });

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
 * Starts the server on the host and port given, else on the environment's HOST and PORT, or, with MERCBOT_LISTEN_SOCKET,
 * on that Unix socket and no TCP port (D-268): an absolute path in a folder that exists. It refuses to start, saying
 * which setting to fix, with a public address in staging or production that isn't https (D-65; http on loopback only
 * while it listens on loopback or a socket), with a kind of AI naming a provider it doesn't accept (D-72), or, behind
 * the single-user gate, listening anywhere but loopback or a socket (D-81), or without `options.role`, the server's role
 * (D-131): `web`, or `computers` for a server that runs only bots' computers for the others. A key its role uses and it
 * isn't given leaves that feature off: the log says so, one line a key (keys.js). The gate is on unless `options.gate`
 * is false (seam S1): a copy built on Mercbot that serves many people passes `gate: false`.
 * @param {{ host?: string, port?: number, gate?: boolean, role?: string }} [options]
 */
async function startServer({ host, port, gate, role } = {}) {
  const runtimeEnv = resolveRuntimeEnv();
  const socketPath = listenSocketOf(runtimeEnv);
  const listenHost = host || runtimeEnv.HOST;
  checkPublicUrl({ ...runtimeEnv, HOST: listenHost });
  checkAiSettings(runtimeEnv);
  const serverRole = checkServerRole(role);
  const listenPort = port ?? Number(runtimeEnv.PORT);
  const serverEnv = { ...runtimeEnv, HOST: listenHost, PORT: String(listenPort), [SERVER_ROLE]: serverRole };
  const app = await createServer({ runtimeEnv: serverEnv, gate, role: serverRole });
  for (const line of missingKeyLines(serverEnv)) app.log.warn(line);
  await app.listen(socketPath ? { path: socketPath } : { port: listenPort, host: listenHost });
  return app;
}

// A machine can be taken away at any time (D-19). On SIGTERM or SIGINT the server drains: it closes live connections
// so pages reconnect elsewhere and saves every bot's browser while requests in progress finish, then stops taking new
// connections and hands back routine runs. It gives up after 25 seconds, inside the usual 30 seconds a platform allows.
const DRAIN_MS = 25000;

/**
 * What drains `app` when a signal asks the server to stop (serve): it closes the app and exits 0 once that is done, or
 * 1 when closing fails, saying why; past DRAIN_MS it gives up, saying so, and exits 1. A second signal while it drains
 * changes nothing.
 * @param {import("fastify").FastifyInstance} app
 * @returns {(signal: string) => Promise<void>}
 */
function drainer(app) {
  let closing = false;
  return async (signal) => {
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
}

/**
 * Mercbot's server as `npm start` runs it (bin/server.js): started as startServer starts it, with `options.gate` and
 * `options.role`, and drained on SIGTERM or SIGINT (drainer). A failed start, one without a role among them, is
 * reported and sets the exit code.
 * @param {{ gate?: boolean, role?: string }} [options]
 */
async function serve({ gate, role } = {}) {
  try {
    const app = await startServer({ gate, role });
    const drain = drainer(app);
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

export { createServer, createServerWith, drainer, frameworkErrors, serve, serveBuild, startServer, trustedProxies };
