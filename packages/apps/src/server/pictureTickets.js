import { randomBytes } from "node:crypto";

// The one-time tickets a draft screen's picture signs its page in with (D-334, screenPictures.js). The server that draws
// a picture issues its ticket and opens the page on its own loopback address, so the ticket is spent on the server that
// issued it, within a request it is still answering: it never has to reach another server (D-15), and a ticket left over
// from a server that stopped meant nothing to anyone else. A ticket names the person's credentials as the request that
// asked for the picture carried them (as JSKIT's connection tickets do), the page's path and the draft's version; it is
// taken once, within TICKET_MS, only at that page, only on a GET from this machine, and signs in nobody else.

/** How long a ticket waits to be spent: the picture's browser asks for its page at once. */
export const TICKET_MS = 60_000;
/** The query value that marks a picture's page, which no page a person opens carries. */
export const PICTURE_MARK = "picture";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const REFUSED = "This picture's ticket isn't valid.";

/**
 * Whether a request came from this machine itself: its connection's address is loopback and nothing forwarded it, so a
 * proxy on this machine passing on someone else's request is never taken for the picture's browser.
 * @param {import("fastify").FastifyRequest} request
 */
const fromThisMachine = (request) =>
  LOOPBACK.has(String(request.raw.socket?.remoteAddress || "")) && !request.headers["x-forwarded-for"] && !request.headers.forwarded;

/** A Cookie header's name and value pairs, as the browser that sent it keeps them. */
const cookiePairs = (header) => String(header || "").split(";").map((part) => part.trim()).filter((part) => part.indexOf("=") > 0)
  .map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)]);

/**
 * A Set-Cookie line that gives the picture's browser a cookie the person's own browser sent: for this server's every
 * path, unreadable to scripts, only on its own site's requests, Secure where its name asks for it (Chromium keeps a
 * Secure cookie from a loopback address), and gone when the browser closes.
 */
const setCookieLine = ([name, value]) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Strict${/^__(?:Host|Secure)-/u.test(name) ? "; Secure" : ""}`;

/** The tickets this server has issued and not yet spent. */
export function createPictureTickets() {
  // readable-check: allow no-process-state - per-process: a ticket is spent on the server that issued it, by its own browser
  const held = new Map();
  const sweep = (at) => {
    for (const [ticket, bound] of held) if (bound.expiresAt <= at) held.delete(ticket);
  };
  /**
   * A new ticket for the page at `path`, of the draft `draft`, signed in with `cookie`.
   * @param {{ cookie: string, path: string, draft: string }} bound
   */
  function issue({ cookie, path, draft }) {
    const at = Date.now();
    sweep(at);
    const ticket = randomBytes(32).toString("base64url");
    held.set(ticket, { cookie: String(cookie || ""), path: String(path), draft: String(draft), expiresAt: at + TICKET_MS });
    return ticket;
  }
  /**
   * The ticket's credentials, once: null when it's unknown, spent, past its time, or for another page or draft. A ticket
   * shown at the wrong page is spent too, so it can never be tried again.
   * @param {string} ticket
   * @param {{ path: string, draft: string }} at
   */
  function take(ticket, { path, draft }) {
    const bound = held.get(String(ticket || ""));
    if (!bound) return null;
    held.delete(String(ticket));
    if (bound.expiresAt <= Date.now() || bound.path !== path || bound.draft !== String(draft || "")) return null;
    return bound;
  }
  return Object.freeze({
    issue,
    take
  });
}

/**
 * The hook in front of every page (onRequest, before any sign-in): a request for a picture's page (`in=picture`) is
 * answered here unless it's a GET from this machine with a ticket for exactly that page, which gives the browser the
 * person's cookies and lets the page load. Any other request passes untouched.
 * @param {ReturnType<typeof createPictureTickets>} tickets
 */
export function pictureTicketHook(tickets) {
  return async function pictureTicket(request, reply) {
    const url = new URL(String(request.raw.url || "/"), "http://server");
    if (url.pathname.startsWith("/api/") || !url.searchParams.getAll("in").includes(PICTURE_MARK)) return undefined;
    const bound = request.method === "GET" && fromThisMachine(request)
      ? tickets.take(url.searchParams.get("ticket"), { path: url.pathname, draft: url.searchParams.get("draft") })
      : null;
    if (!bound) {
      return reply.code(403).header("cache-control", "no-store").type("text/plain; charset=utf-8").send(REFUSED);
    }
    reply.header("set-cookie", cookiePairs(bound.cookie).map(setCookieLine)).header("cache-control", "no-store");
    return undefined;
  };
}
