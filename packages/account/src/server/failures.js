import { randomInt } from "node:crypto";
import { isAppError } from "@jskit-ai/kernel/server/runtime/errors";

// A failure's reference (D-312): four letters and digits a person can read out, without look-alikes (no 0/O, 1/I/L).
// It names one failure among a short window's; the log line and any record of it carry its time, so a rare repeat is
// told apart without a table of references.
const REF_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const REF_LENGTH = 4;
/** A failure's message is kept to this many characters, its stack to STACK_CHARS. */
const MESSAGE_CHARS = 500;
const STACK_CHARS = 4000;

/** A new reference, such as "A7K2". */
export function failureRef() {
  return Array.from({ length: REF_LENGTH }, () => REF_LETTERS[randomInt(REF_LETTERS.length)]).join("");
}

/** `text` cut to `most` characters. */
const cut = (text, most) => String(text ?? "").slice(0, most);

// What a failure's words may hold of what the code was handling: a bearer token, an email address, and any token of
// 32 or more letters, digits, - and _ (a key, a hex digest, a request's ID), as the meter's `withoutSecrets` takes out.
// A domain's last part is letters, so a package's version (`kernel@1.2.3`) is no address.
const BEARER = /\bBearer\s+\S+/giu;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/gu;
const LONG_TOKEN = /[\w-]{32,}/gu;
const REMOVED = "[removed]";

// Only what is kept is scrubbed, with room for a secret running past the cut: an address is at most 254 characters, and
// a longer token cut here still has 32 of its characters to be found by. The email pattern's time grows with the square
// of a long word's length, so a failure's whole words (a database error naming the long value it refused) aren't read.
const SCRUB_ROOM = 256;

/**
 * `text` cut to `most` characters, its bearer tokens, email addresses and long tokens replaced with [removed] before
 * it's cut, so no part of one is kept.
 */
const scrubbed = (text, most) =>
  cut(text, most + SCRUB_ROOM)
    .replace(BEARER, `Bearer ${REMOVED}`)
    .replace(EMAIL, REMOVED)
    .replace(LONG_TOKEN, REMOVED)
    .slice(0, most);

/** A failure's message as it's kept and logged: cut to MESSAGE_CHARS and scrubbed. */
export const scrubbedMessage = (text) => scrubbed(text, MESSAGE_CHARS);

/** A failure's stack as it's kept and logged: cut to STACK_CHARS and scrubbed. */
export const scrubbedStack = (text) => scrubbed(text, STACK_CHARS);

/**
 * A failure as it's logged and recorded: never the request's body, headers, cookies or query, only its method and
 * route, and who it was for; its message and stack without bearer tokens, email addresses or long tokens (scrubbed).
 * @param {{ ref: string, source: "server" | "browser", status?: number | null, code?: string, message?: string,
 *   stack?: string, method?: string, route?: string, page?: string, userId?: string | null, homeId?: string | null }} fields
 * @returns {import("./types.js").Failure}
 */
export function failureEntry({ ref, source, status = null, code = "", message = "", stack = "", method = "", route = "", page = "", userId = null, homeId = null }) {
  return {
    ref,
    at: new Date().toISOString(),
    source,
    status: Number.isInteger(status) ? status : null,
    code: cut(code, 100),
    message: scrubbedMessage(message),
    stack: scrubbedStack(stack),
    method: cut(method, 10),
    route: cut(route, 300),
    page: cut(page, 300),
    userId: userId == null ? null : String(userId),
    homeId: homeId == null ? null : String(homeId)
  };
}

/**
 * Where failures go once logged: to the recorder a feature gives (`mercbot.failure-recorder`, FailuresFeature.js), else
 * nowhere more. Recording never delays or breaks an answer: it runs after it, and a recorder's own failure is logged
 * and dropped.
 * @param {{ warn: (fields: object, message: string) => void }} log
 */
function createFailures(log) {
  let recorder = null;
  /** @param {import("./types.js").FailureRecorder | null} given */
  function useRecorder(given) {
    recorder = given || null;
  }
  /** @param {import("./types.js").Failure} entry */
  function record(entry) {
    if (!recorder) return;
    const keeping = recorder;
    Promise.resolve()
      .then(() => keeping.record(entry))
      .catch((error) => log.warn({ ref: entry.ref, reason: error?.message || String(error) }, "Recording a failure failed"));
  }
  return Object.freeze({
    useRecorder,
    record
  });
}

/** True when `error` or one in its cause chain is a refusal the app threw: an AppError or an action's refusal. */
function threwRefusal(error) {
  const seen = new Set();
  for (let found = error; found && typeof found === "object" && !seen.has(found); found = found.cause) {
    if (isAppError(found) || found.name === "ActionRuntimeError") return true;
    seen.add(found);
  }
  return false;
}

/**
 * A 501 the app sent or threw is a refusal it means (it doesn't offer that operation), as JSKIT's error handler treats
 * it; one another service answered (a files bucket's NotImplemented), which JSKIT hides as "Internal server error.", is
 * a failure like any other 5xx.
 */
const unexpected = (status, cause) => status >= 500 && !(status === 501 && (!cause || threwRefusal(cause)));

/**
 * An unexpected failure of the server's, logged once under a new reference with its cause (scrubbed, as it's kept), the
 * method and route, and the person and home, and its reference named in the answer's `X-Mercbot-Ref` header: the failure, to record.
 * @param {import("fastify").FastifyRequest & { user?: { id?: unknown } | null, workspace?: { id?: unknown } | null }} request
 * @param {import("fastify").FastifyReply} reply
 * @param {{ cause?: { name?: string, message?: string, stack?: string, code?: unknown } | null, status: number, code?: string, message?: string }} failure
 * @returns {import("./types.js").Failure}
 */
export function referFailure(request, reply, { cause = null, status, code = "", message = "" }) {
  const entry = failureEntry({
    ref: failureRef(),
    source: "server",
    status,
    code,
    message,
    stack: String(cause?.stack || ""),
    method: request.method,
    route: String(request.routeOptions?.url || ""),
    userId: request.user?.id ?? null,
    homeId: request.workspace?.id ?? null
  });
  const { ref, method, route, userId, homeId } = entry;
  // The cause's own words as the entry keeps them (scrubbed) and its code, never the rest of what it carried (a
  // database error's row values, say).
  const err = cause ? { type: String(cause.name || "Error"), message: entry.message, stack: entry.stack, code: cause.code } : undefined;
  request.log.error({ err, ref, method, route, status: entry.status, userId, homeId }, "Unexpected failure");
  reply.header("x-mercbot-ref", entry.ref);
  return entry;
}

/**
 * Gives every unexpected failure (a 5xx answer, a 501 refusal aside) a reference (D-312): the answer carries it as
 * `details.ref` (a JSON:API answer in each error's `meta.params.ref` as well) and the `X-Mercbot-Ref` header, and the
 * server logs one line under it with the real cause, the method and route, and the person and home, then hands the
 * failure to the recorder (`app.failures`, createFailures). The cause is the error the route threw (`onError`, which
 * runs before the error handler); a 5xx a route answers itself is logged with its answer's words. Fastify's router
 * answers before any hook runs, so its own 500 is referred in `frameworkErrors` (server.js).
 * @param {import("fastify").FastifyInstance} app
 */
export function registerFailureReferences(app) {
  const failures = createFailures(app.log);
  app.decorate("failures", failures);
  app.decorateRequest("failureCause", null);
  app.decorateRequest("failure", null);
  app.addHook("onError", async (request, _reply, error) => {
    request.failureCause = error;
  });
  app.addHook("preSerialization", async (request, reply, payload) => {
    const cause = request.failureCause;
    if (!unexpected(reply.statusCode, cause) || !payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
    request.failure = referFailure(request, reply, {
      cause,
      status: reply.statusCode,
      code: String(cause?.code || payload.code || ""),
      message: String(cause?.message || payload.error || payload.message || "")
    });
    const { ref } = request.failure;
    const details = payload.details && typeof payload.details === "object" ? payload.details : {};
    // A JSON:API answer's client keeps only each error's `meta.params`, so the reference goes there too.
    const errors = Array.isArray(payload.errors)
      ? { errors: payload.errors.map((each) => ({ ...each, meta: { ...each?.meta, params: { ...each?.meta?.params, ref } } })) }
      : {};
    return { ...payload, ...errors, details: { ...details, ref } };
  });
  app.addHook("onResponse", async (request) => {
    if (request.failure) failures.record(request.failure);
  });
  return failures;
}
