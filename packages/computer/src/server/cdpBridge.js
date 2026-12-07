import { randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { fromThisMachine, ownOrigin } from "@local/files/own-machine";

// A bot's browser runs in gVisor (D-47) and offers its remote control (CDP) as a Unix socket, and
// a published server may listen on no TCP port but its own (D-68). Stagehand and Puppeteer reach
// the browser through that port instead: /api/computer-cdp/<key>/devtools/..., where <key> is a
// fresh random 256-bit key for each computer's browser, known only to this process. Only this
// machine's own connections that came through no proxy are let through; the rest are refused.
const PREFIX = "/api/computer-cdp/";
const KEY = /^[0-9a-f]{64}$/u;

// A server that listens on a Unix socket (D-268) has no TCP port to come back in on, and the
// socket is what a proxy in front forwards to. There each browser's address is a name no resolver
// answers, `ws://<key>.cdp.mercbot.invalid/devtools/...`, which this process alone connects to the
// browser's own socket, with nothing listening anywhere: Stagehand's WebSocket (Node's own) through
// the dispatcher below, Puppeteer's (the ws package) as `ws+unix:` (`puppeteerEndpoint`).
const DIRECT = /^([0-9a-f]{64})\.cdp\.mercbot\.invalid$/u;
// readable-check: allow no-process-state - per-process: routes to the browsers on this machine's own sockets, for this process's own connections
const direct = new Map();
let routing = null;

/** The browser's socket a direct address's host names, or undefined. */
const directSocket = (hostname) => direct.get(DIRECT.exec(String(hostname || ""))?.[1]);

/** A request's headers with its Host as the browser takes it: an IP address, never a name. */
function browserHost(headers) {
  if (Array.isArray(headers)) {
    const pairs = [];
    for (let index = 0; index < headers.length; index += 2) {
      if (String(headers[index]).toLowerCase() !== "host") pairs.push(headers[index], headers[index + 1]);
    }
    return [...pairs, "host", "127.0.0.1"];
  }
  const kept = Object.entries(headers || {}).filter(([name]) => name.toLowerCase() !== "host");
  return { ...Object.fromEntries(kept), host: "127.0.0.1" };
}

/**
 * Sends this process's requests to a direct address to the browser's socket, and every other one
 * where it went before. Set once, the first time a bridge is on a socket; undici loads only then,
 * as loading it sets a default for the whole process.
 */
function routeDirectly() {
  routing ??= import("undici").then((undici) => installRouting(undici));
  return routing;
}

function installRouting({ Agent, Dispatcher, getGlobalDispatcher, setGlobalDispatcher }) {
  const before = getGlobalDispatcher();
  const toBrowser = new Agent({
    connect: (options, callback) => {
      const socketPath = directSocket(options.hostname);
      if (!socketPath) return callback(new Error("That browser's route is closed."), null);
      const socket = net.connect(socketPath);
      socket.once("connect", () => callback(null, socket));
      socket.once("error", (error) => callback(error, null));
      return socket;
    }
  });
  class Routed extends Dispatcher {
    dispatch(options, handler) {
      if (!directSocket(new URL(String(options.origin)).hostname)) return before.dispatch(options, handler);
      return toBrowser.dispatch({ ...options, headers: browserHost(options.headers) }, handler);
    }

    close(...args) {
      return before.close(...args);
    }

    destroy(...args) {
      return before.destroy(...args);
    }
  }
  setGlobalDispatcher(new Routed());
}

/**
 * The address Puppeteer connects with: on a socket, `ws+unix:` to the browser's own socket, which
 * its ws package dials itself; else the address as it is.
 * @param {string} url
 */
export function puppeteerEndpoint(url) {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  const socketPath = parsed && directSocket(parsed.hostname);
  return socketPath ? `ws+unix:${socketPath}:${parsed.pathname}` : url;
}

/** Chrome's GET /json/version, asked over its Unix socket. */
function browserVersion(socketPath) {
  return new Promise((resolve, reject) => {
    const request = http.get({ socketPath, path: "/json/version", headers: { host: "127.0.0.1" }, timeout: 3000 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        try {
          resolve(response.statusCode === 200 ? JSON.parse(body) : null);
        } catch (error) {
          reject(error);
        }
      });
    });
    request.once("timeout", () => request.destroy(new Error("The browser didn't answer.")));
    request.once("error", reject);
  });
}

/** Passes an upgrade request on to the Unix socket as `target`, then both ways byte for byte. */
function pipeUpgrade(request, socket, head, socketPath, target) {
  const upstream = net.connect(socketPath);
  const close = () => {
    socket.destroy();
    upstream.destroy();
  };
  upstream.once("error", close);
  socket.once("error", close);
  upstream.once("close", close);
  socket.once("close", close);
  upstream.once("connect", () => {
    const lines = [`${request.method} ${target} HTTP/${request.httpVersion}`];
    for (let index = 0; index < request.rawHeaders.length; index += 2) {
      lines.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
}

/**
 * The bridge between Stagehand and Puppeteer, which take only a ws:// address, and the browsers'
 * Unix sockets: through this server's own port, or, on a server listening on a Unix socket (D-268),
 * directly (`puppeteerEndpoint`).
 */
export function createCdpBridge() {
  const routes = new Map();
  let origin = "";
  let onSocket = false;
  let ready = null;

  /**
   * This server listens at `address`; its own connections reach it there, or, on a Unix socket (its path), each
   * browser's own socket directly.
   */
  function listening(address) {
    onSocket = typeof address === "string";
    ready = onSocket ? routeDirectly() : null;
    origin = onSocket ? "" : ownOrigin(address, "ws");
  }

  /**
   * One browser's route: `browserUrl()` is its ws:// address through this server once the browser
   * answers (empty until then), and `close()` ends the route.
   */
  function route(socketPath) {
    const key = randomBytes(32).toString("hex");
    routes.set(key, socketPath);
    return {
      async browserUrl() {
        if (!origin && !onSocket) throw new Error("This server isn't listening yet.");
        const version = await browserVersion(socketPath);
        const pathname = version?.webSocketDebuggerUrl ? new URL(version.webSocketDebuggerUrl).pathname : "";
        if (!pathname.startsWith("/devtools/")) return "";
        if (!onSocket) return `${origin}${PREFIX}${key}${pathname}`;
        await ready;
        direct.set(key, socketPath);
        return `ws://${key}.cdp.mercbot.invalid${pathname}`;
      },
      close() {
        routes.delete(key);
        direct.delete(key);
      }
    };
  }

  /**
   * Takes this server's WebSocket upgrades for the routes; returns a function that stops, ending the connections still
   * open too: the server can't close while one is.
   */
  function attach(httpServer) {
    const open = new Set();
    const onUpgrade = (request, socket, head) => {
      const url = String(request.url || "");
      if (!url.startsWith(PREFIX)) return;
      const rest = url.slice(PREFIX.length);
      const key = rest.slice(0, 64);
      const target = rest.slice(64);
      const socketPath = KEY.test(key) ? routes.get(key) : undefined;
      if (!socketPath || !target.startsWith("/devtools/") || !fromThisMachine(socket, request.headers)) {
        // Node takes the HTTP server's error listener off an upgrade's socket: a reset ends this one alone.
        socket.on("error", () => socket.destroy());
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        return;
      }
      open.add(socket);
      socket.once("close", () => open.delete(socket));
      pipeUpgrade(request, socket, head, socketPath, target);
    };
    httpServer.on("upgrade", onUpgrade);
    return () => {
      httpServer.off("upgrade", onUpgrade);
      for (const key of routes.keys()) direct.delete(key);
      routes.clear();
      for (const socket of open) socket.destroy();
    };
  }

  return Object.freeze({
    listening,
    route,
    attach
  });
}
