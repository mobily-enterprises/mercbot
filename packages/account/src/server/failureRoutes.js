import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { AccountError } from "./accountError.js";
import { failureEntry, failureRef } from "./failures.js";

// A page sends at most 10 failures a load (browserFailures.js); one person's pages send at most 20 a minute here, each
// at most 8 KB, and only once signed in: a route anyone could fill would fill the log.
const REPORTING = Object.freeze({
  auth: "required",
  visibility: checkRouteVisibility("user"),
  rateLimit: { max: 20, timeWindow: "1 minute" },
  bodyLimit: 8 * 1024
});

/** A page's path alone (none for what isn't an address): never its host, query or fragment, which may hold what the person typed. */
const pathOnly = (page) => (page ? URL.parse(String(page), "http://page.invalid")?.pathname ?? "" : "");

/**
 * A browser's own failures (D-312): `POST /api/browser-failures` takes `{ message, stack, page }` from the signed-in
 * person's page, logs it under a new reference, hands it to the recorder, and answers `{ ref }`.
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {{ record: (failure: import("./types.js").Failure) => void }} failures
 */
export function registerFailureRoutes(http, failures) {
  http.router.register("POST", "/api/browser-failures", REPORTING, async (request, reply) => {
    const { message, stack, page } = request.body || {};
    if (typeof message !== "string" || !message.trim()) {
      throw new AccountError(400, "Say what failed.", { code: "browser_failure_without_message" });
    }
    const failure = failureEntry({
      ref: failureRef(),
      source: "browser",
      message: message.trim(),
      stack: typeof stack === "string" ? stack : "",
      page: pathOnly(page),
      userId: request.user?.id ?? null
    });
    request.log.warn({ ref: failure.ref, page: failure.page, message: failure.message, userId: failure.userId }, "Browser failure");
    failures.record(failure);
    reply.send({ ref: failure.ref });
  });
}
