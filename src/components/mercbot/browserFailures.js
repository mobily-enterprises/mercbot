// A page's own uncaught errors (D-312): a script error, a promise nobody caught, a screen that crashed. Each is sent to the
// server, which logs it under a reference, so failures nobody reports are seen too. A page sends each distinct message
// once and 10 at most, only its path (never its query or data), and drops a send that fails: never a loop of reports
// about reporting.
const MOST_PER_PAGE = 10;

/** Sends one failure to the server, for the signed-in person: the HTTP client loads only then, never in every page's first load. */
const sendFailure = async (failure) => {
  const { httpClient } = await import("./httpClient.js");
  return httpClient.request("/api/browser-failures", { method: "POST", body: failure });
};

/**
 * Reports the page's uncaught errors: `target`'s `error` and `unhandledrejection`, and the Vue app's errorHandler, which
 * still logs each to the console as Vue does without one.
 * @param {{ config: { errorHandler?: Function } }} app the Vue app
 * @param {Window} target
 * @param {(failure: { message: string, stack: string, page: string }) => Promise<unknown>} [send]
 */
export function reportBrowserFailures(app, target, send = sendFailure) {
  const seen = new Set();
  function report(error) {
    const message = String(error?.message || error || "").trim().slice(0, 500);
    if (!message || seen.has(message) || seen.size >= MOST_PER_PAGE) return;
    seen.add(message);
    const failure = { message, stack: String(error?.stack || "").slice(0, 4000), page: String(target.location?.pathname || "") };
    Promise.resolve()
      .then(() => send(failure))
      .catch(() => {});
  }
  // Another site's script error reaches the page only as "Script error.", with no error, stack or file: not sent.
  // readable-check: allow released-listeners - shared resource: the page's own errors, for its whole life
  target.addEventListener("error", (event) => {
    if (event.error || event.message !== "Script error.") report(event.error || event.message);
  });
  // readable-check: allow released-listeners - shared resource: the page's own errors, for its whole life
  target.addEventListener("unhandledrejection", (event) => report(event.reason));
  const before = app.config.errorHandler;
  app.config.errorHandler = (error, instance, info) => {
    report(error);
    if (before) before(error, instance, info);
    else console.error(error);
  };
}
