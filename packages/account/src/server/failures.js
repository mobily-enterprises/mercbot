import { randomInt } from "node:crypto";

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

/**
 * A failure as it's logged and recorded: never the request's body, headers, cookies or query, only its method and
 * route, and who it was for.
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
    message: cut(message, MESSAGE_CHARS),
    stack: cut(stack, STACK_CHARS),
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

/** A 501 is a refusal the app means (it doesn't offer that operation), as JSKIT's error handler treats it. */
const unexpected = (status) => status >= 500 && status !== 501;

/**
 * Gives every unexpected failure (a 5xx answer, a 501 aside) a reference (D-312): the answer carries it as
 * `details.ref` and the `X-Mercbot-Ref` header, and the server logs one line under it with the real cause, the method
 * and route, and the person and home, then hands the failure to the recorder (`app.failures`, createFailures). The
 * cause is the error the route threw (`onError`, which runs before the error handler); a 5xx answered without one
 * (Fastify's router, `frameworkErrors`) is logged with its answer's words.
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
    if (!unexpected(reply.statusCode) || !payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
    const cause = request.failureCause;
    const ref = failureRef();
    const entry = failureEntry({
      ref,
      source: "server",
      status: reply.statusCode,
      code: String(cause?.code || payload.code || ""),
      message: String(cause?.message || payload.error || payload.message || ""),
      stack: String(cause?.stack || ""),
      method: request.method,
      route: String(request.routeOptions?.url || ""),
      userId: request.user?.id ?? null,
      homeId: request.workspace?.id ?? null
    });
    request.log.error({ err: cause || undefined, ref, method: entry.method, route: entry.route, status: entry.status, userId: entry.userId, homeId: entry.homeId }, "Unexpected failure");
    request.failure = entry;
    reply.header("x-mercbot-ref", ref);
    const details = payload.details && typeof payload.details === "object" ? payload.details : {};
    return { ...payload, details: { ...details, ref } };
  });
  app.addHook("onResponse", async (request) => {
    if (request.failure) failures.record(request.failure);
  });
  return failures;
}
