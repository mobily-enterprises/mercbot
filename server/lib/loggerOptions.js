import pino from "pino";

// A page's own address carries the token that opens it, as the first part after its `pages/` folder: a viewer's
// 12-hour frame address (D-74), and any other address that opens a page by a token. The request log names them
// without it. A token is a long run of base64url, with a seal after a dot when it is signed; a route's own words
// (frame, versions, copy) are short, so they stay.
const PAGE_TOKEN = /^(\/api\/(?:[^/?#]+\/)*?pages\/)[A-Za-z0-9_-]{32,}(?:\.[A-Za-z0-9_-]+)?(?=[/?#]|$)/u;
// What opens something on its own when it is in an address's query (D-284): a person's own copy's key (/open?key=, D-81),
// a sign-in provider's code and state on the way back (the sign-in page, Connect apps' callback), a computer screen's
// ticket, a stream's ticket and a signed link (JSKIT's), an email change's or a password reset's token, a sign-up's
// confirmation link (JSKIT's) and a one-time sign-in link's `signin` (one a copy built on Mercbot may send). The request
// log names each without its value, in any address.
const SECRET_PARAMS = ["key", "code", "state", "ticket", "token", "jskit_ticket", "jskit_link", "confirmation_token", "signin"];
const SECRET_PARAM = new RegExp(`([?&](?:${SECRET_PARAMS.join("|")})=)[^&#]*`, "gu");

/**
 * The Fastify logger's options. Fastify's logger serializes only the `err` key, so the same serializer under `error`
 * keeps the message and stack of `logger.error({ error }, "...")`. A request is logged as Fastify logs it, with a
 * page's token, and every secret its query holds (SECRET_PARAMS), left out of its address. LOG_LEVEL sets the level,
 * info without it: a server a test starts is given warn (testServerEnv, tests/support/testEnv.mjs), as `jskit test` sets
 * it, so a test server doesn't log every request.
 * @param {Record<string, string | undefined>} runtimeEnv
 */
function buildLoggerOptions(runtimeEnv) {
  return {
    level: String(runtimeEnv.LOG_LEVEL || "").trim() || "info",
    serializers: {
      error: pino.stdSerializers.err,
      req: (request) => ({
        method: request.method,
        url: String(request.url || "").replace(PAGE_TOKEN, "$1…").replace(SECRET_PARAM, "$1…"),
        version: request.headers?.["accept-version"],
        host: request.host,
        remoteAddress: request.ip,
        remotePort: request.socket?.remotePort
      })
    }
  };
}

export { buildLoggerOptions };
