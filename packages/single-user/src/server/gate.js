import http from "node:http";
import { serverPage } from "@local/account/server-page";
import { isLoopbackHost } from "@local/account/this-copy";
import { keyMatcher } from "./key.js";

// A person's own copy (D-81) answers this computer only, and only the person: every request and websocket, Socket.IO's
// included, passes these checks before anything else in Mercbot sees it.
//   1. The Host is localhost, 127.0.0.1 or [::1] on the server's own port, so another site's name that resolves to this
//      computer (DNS rebinding) gets nothing.
//   2. Routes that prove themselves pass, their address read as given and as a URL resolves it: the health check, which
//      says only that the server is up; another server's work, the bots' browsers and Google Drive mounts, each with its
//      own key; a page's sealed frame (D-74), whose address carries its own signed token, since the frame is
//      credentialless and sends no cookie; the providers' return from a connection, which its OAuth state proves; and
//      the page GitHub shows after installing the copy's GitHub App (D-128), which says only that, and comes from
//      github.com without the key's cookie; and a draft screen's picture page (D-334), which the server's own browser
//      opens with a one-time ticket the apps' hook checks before anything answers it (pictureTickets.js).
//   3. /open?key=<the key> opens Mercbot (SingleUserFeature).
//   4. Anything that changes something, and every websocket, comes from Mercbot's own page (its Origin), beside JSKIT's
//      CSRF token.
//   5. Everything else carries the key's cookie (KEY_COOKIE), or gets a plain page saying to run `mercbot open` in a
//      terminal on this computer.
//   6. There's no sign-in, registration, sign-out, password, members or invitations to reach, however their address is
//      escaped or ended ("#" ends a path for the router as "?" does).
// An address is asked for from / (origin-form): one written whole (absolute-form, as a proxy is sent) or "*" is refused
// first, since the router finds a whole address's route by its path, which none of these rules would have read.
export const KEY_COOKIE = "mercbot_key";

const OWN_PROOF = [
  /^\/api\/health(?:[/?]|$)/u,
  /^\/api\/internal\/computer(?:\?|$)/u,
  /^\/api\/computer-cdp\//u,
  /^\/api\/files\/drive-token(?:\?|$)/u,
  /^\/api\/pages\//u,
  /^\/api\/connections\/callback(?:\?|$)/u,
  /^\/api\/connections\/github\/installed(?:\?|$)/u,
  /^\/w\/[^?#]+\?(?:[^#]*&)?in=picture(?:[&#]|$)/u
];
const NOT_ON_ONE_COMPUTER = [
  /^\/api\/(?:register|login|logout|password|oauth|dev-auth)(?:[/?#]|$)/u,
  /^\/api\/settings\/security(?:[/?#]|$)/u,
  /^\/api\/workspace\/invitations(?:[/?#]|$)/u,
  /^\/api\/w\/[^/?#]+\/(?:invites(?:[/?#]|$)|members\/)/u
];
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const REFUSALS = Object.freeze({
  host: { status: 421, text: "Mercbot answers only at its own address on this computer, such as http://127.0.0.1." },
  origin: { status: 403, text: "Refused: this didn't come from Mercbot's own page." },
  key: { status: 401, text: "To open Mercbot, run mercbot open in a terminal on this computer." },
  target: { status: 400, text: "Refused: Mercbot answers only its own addresses, written from /." },
  absent: { status: 404, text: "Your own copy of Mercbot has no sign-in, accounts, members or invitations." }
});

/** The value of the cookie `name` in a request's Cookie header, or null. */
export function cookieOf(request, name) {
  for (const part of String(request.headers.cookie || "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/**
 * Why a request is refused (one of REFUSALS), or null to let it through.
 * @param {{ key: string, port: number, matches?: (given: unknown) => boolean }} copy the key and the port the server
 *   listens on; `matches` is keyMatcher(key), made once by a server that checks every request with it
 * @param {import("node:http").IncomingMessage} request
 * @param {boolean} upgrade whether it asks for a websocket
 */
export function refusalOf({ key, port, matches }, request, upgrade) {
  const isKey = (given) => (matches ?? keyMatcher(key))(given);
  const host = String(request.headers.host || "").toLowerCase();
  const [, name, given] = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?$/u.exec(host) || [];
  if (!name || Number(given || 80) !== port) return REFUSALS.host;
  const url = String(request.url || "/");
  if (!url.startsWith("/")) return REFUSALS.target;
  if (OWN_PROOF.some((route) => route.test(url) && route.test(resolved(url)))) return null;
  if (/^\/open(?:\?|$)/u.test(url) && !upgrade) {
    return isKey(new URL(url, "http://copy").searchParams.get("key")) ? null : REFUSALS.key;
  }
  if ((upgrade || !SAFE_METHODS.has(String(request.method).toUpperCase())) && request.headers.origin !== `http://${host}`) {
    return REFUSALS.origin;
  }
  if (!isKey(cookieOf(request, KEY_COOKIE))) return REFUSALS.key;
  // Matched as the router finds the route, which decodes the address's escapes first (/api/%6Cogin is /api/login).
  const escaped = decoded(url);
  return NOT_ON_ONE_COMPUTER.some((route) => route.test(url) || route.test(escaped)) ? REFUSALS.absent : null;
}

/**
 * An address as a URL reads it, dots and backslashes resolved (/api/pages/x/../../session is /api/session), as a
 * websocket's listener may read it (vncBridge.js); "" for one that isn't an address.
 */
function resolved(url) {
  try {
    const { pathname, search } = new URL(url, "http://copy");
    return `${pathname}${search}`;
  } catch {
    return "";
  }
}

/** An address with its escapes decoded, or as it is when one is malformed (the router refuses it then). */
function decoded(url) {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/** A refusal as a plain page, its words alone in Mercbot's look (serverPage.js), never cached. */
function page({ text }) {
  const escaped = text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/mercbot open/u, "<code>mercbot open</code>");
  return serverPage({ title: "Mercbot", body: `<p>${escaped}</p>` });
}

const HEADERS = Object.freeze({
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer"
});

/**
 * Fastify's serverFactory for a person's own copy: an HTTP server that checks every request and websocket upgrade
 * (refusalOf) before any listener sees it. Socket.IO, the live screen and the browsers' remote control listen on this
 * same server, so they are checked too. It keeps idle connections open as long as a server Fastify makes itself
 * (its keepAliveTimeout, 72 s unless set), which Fastify sets only on its own servers: with Node's 5 s, a client that
 * keeps an idle connection longer than the server says it will, as Playwright's request context does, can send a
 * request on it just as the server closes it, and gets ECONNRESET.
 * @param {string} key
 * @param {{ port?: number }} [listening] on a Unix socket, the port of what forwards to it, which a request's Host names
 * @returns {(handler: import("node:http").RequestListener, options?: { keepAliveTimeout?: number }) => import("node:http").Server}
 */
export function singleUserServer(key, { port } = {}) {
  return (handler, options = {}) => {
    const server = http.createServer(handler);
    if (options.keepAliveTimeout) server.keepAliveTimeout = options.keepAliveTimeout;
    const emit = server.emit.bind(server);
    // What every check compares with, kept from when the server starts listening: the key, its digest made once
    // (keyMatcher), and the port: on a Unix socket (D-268), which has none, the port of what forwards to it (`port`).
    const matches = keyMatcher(key);
    let listening = Object.freeze({ key, port: undefined, matches });
    server.on("listening", () => {
      const address = server.address();
      listening = Object.freeze({ key, port: typeof address === "string" ? port : address?.port, matches });
    });
    server.emit = (event, ...args) => {
      if (event === "request") {
        const [request, response] = args;
        const refusal = refusalOf(listening, request, false);
        if (!refusal) return emit(event, ...args);
        response.writeHead(refusal.status, HEADERS).end(request.method === "HEAD" ? undefined : page(refusal));
        return true;
      }
      if (event === "upgrade") {
        const [request, socket] = args;
        const refusal = refusalOf(listening, request, true);
        if (!refusal) return emit(event, ...args);
        const body = page(refusal);
        const head = Object.entries({ ...HEADERS, "content-length": Buffer.byteLength(body), connection: "close" })
          .map(([name, value]) => `${name}: ${value}`).join("\r\n");
        // Node takes the HTTP server's error listener off an upgrade's socket: a reset ends this one alone.
        socket.on("error", () => socket.destroy());
        socket.end(`HTTP/1.1 ${refusal.status} ${http.STATUS_CODES[refusal.status]}\r\n${head}\r\n\r\n${body}`);
        return true;
      }
      return emit(event, ...args);
    };
    return server;
  };
}

/**
 * A person's own copy listens on this computer only: it refuses to start at any HOST but 127.0.0.1 or ::1, unless it
 * listens on a Unix socket (MERCBOT_LISTEN_SOCKET, D-268), which only this computer reaches.
 * @param {{ HOST?: string, MERCBOT_LISTEN_SOCKET?: string }} env
 */
export function checkSingleUserHost(env) {
  if (String(env.MERCBOT_LISTEN_SOCKET || "").trim()) return;
  if (!isLoopbackHost(env.HOST)) {
    throw new Error(`Mercbot listens on this computer only: set HOST to 127.0.0.1 or ::1, not ${env.HOST || "unset"}.`);
  }
}
