import type { Browser, BrowserContext, Request as PageRequest } from "@playwright/test";

// The API guard's watch over a test's pages (harness.ts `apiGuard`, guardedSharedPage): every answer of 400 or more
// from the app's API to a page, every call of a page's that gets no answer, and JSKIT's "Attention required" dialog.
// harness.ts decides which of them a test expects.

/** The header a test puts on an answer it makes up itself (route.fulfill), so the API guard leaves it alone. */
export const MADE_UP = "x-e2e-made-up";

/** How long the API guard waits, once a test has ended, for the API calls its pages are still waiting on. */
export const SETTLE_MS = 10_000;

/**
 * Mercbot asks for notifications as it opens, and reminds with a bar while they're off (notifyNudge.js): every spec runs
 * as a person who said not to be reminded, but a spec that tests them (optInNotifyNudge). A page init script.
 */
export function noNotifyReminders() {
  if (localStorage.getItem("e2e.notifyNudge") !== "1") localStorage.setItem("mercbot.notify.noReminders", "1");
}

/** "METHOD /path?query" for a call to the app's API, or "" for any other request. */
function apiCall(request: PageRequest) {
  const { pathname, search } = new URL(request.url());
  return pathname.startsWith("/api/") ? `${request.method()} ${pathname}${search}` : "";
}

// How each browser engine reports a request the page itself cut off (by leaving it, or aborting it). Firefox says
// NS_ERROR_ABORT for an event stream still open when the page leaves for another site (a phone's sign-in, which
// reaches its hand-off page through the router and leaves from there), NS_BINDING_ABORTED for other calls.
const GAVE_UP = new Set(["net::ERR_ABORTED", "NS_BINDING_ABORTED", "NS_ERROR_ABORT", "Load request cancelled"]);

type GuardWindow = { e2eAttentionRequired: (text: string) => void; e2ePending?: () => string[] };

/** The API guard's watch over one browser context: it adds what it finds to `problems`. */
async function watchContext(context: BrowserContext, problems: string[]) {
  context.on("response", (response) => {
    const call = apiCall(response.request());
    if (call && response.status() >= 400 && !response.headers()[MADE_UP]) problems.push(`${response.status()} ${call}`);
  });
  context.on("requestfailed", (request) => {
    const call = apiCall(request);
    // A call the page gave up itself (it left the page, or no longer needed the answer) is no fault: each engine says
    // so in its own words (Chromium, Firefox, WebKit).
    const reason = request.failure()?.errorText || "failed";
    if (call && !GAVE_UP.has(reason)) problems.push(`no answer (${reason}): ${call}`);
  });
  // A context the test makes itself gets the test's own context's reminder setting too (harness.ts `context`).
  await context.addInitScript(noNotifyReminders);
  await context.exposeBinding("e2eAttentionRequired", (_source, text: string) => problems.push(`"Attention required" dialog: ${text}`));
  await context.addInitScript(() => {
    const guard = window as unknown as GuardWindow;
    // The page's own calls to the API still on their way (e2ePending), which the guard asks each page for once the
    // test ends. A document that's left takes its calls with it, and can't be asked: Playwright doesn't say that the
    // browser cut them off, and may even report one only after the document has gone.
    const pending = new Map<number, string>();
    let next = 0;
    const send = window.fetch;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const answer = send(input, init);
      const url = URL.parse(input instanceof Request ? input.url : String(input), location.href);
      if (!url?.pathname.startsWith("/api/")) return answer;
      const id = next++;
      pending.set(id, `${(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase()} ${url.pathname}${url.search}`);
      return answer.finally(() => pending.delete(id));
    };
    guard.e2ePending = () => [...pending.values()];
    // Once its document is left (pagehide), what a page shows is never seen: the dialog for a call that leaving cut
    // off ("Network request failed.") isn't a fault, until the document is shown again.
    let left = false;
    addEventListener("pagehide", () => {
      left = true;
    });
    addEventListener("pageshow", () => {
      left = false;
    });
    const told = new Set<string>();
    new MutationObserver(() => {
      if (left) return;
      for (const title of document.querySelectorAll(".v-card-title")) {
        if (title.textContent?.trim() !== "Attention required") continue;
        const text = ((title.closest(".v-card") as HTMLElement | null)?.innerText || "").replace(/\s+/gu, " ").trim();
        if (!told.has(text)) {
          told.add(text);
          guard.e2eAttentionRequired(text);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

/** The API calls the live documents of `contexts` are still waiting on. */
async function pendingCalls(contexts: BrowserContext[]) {
  const frames = contexts.flatMap((context) => context.pages()).flatMap((page) => page.frames());
  const asked = frames.map((frame) => frame.evaluate(() => (window as unknown as GuardWindow).e2ePending?.() ?? []).catch(() => []));
  return (await Promise.all(asked)).flat();
}

/**
 * The API guard around `run` (harness.ts `apiGuard`), on `context` and every context made meanwhile: resolves with
 * the problems it found, once the calls still on their way have answered or `settleMs` has passed.
 */
export async function apiGuardProblems({ browser, context, settleMs = SETTLE_MS }: { browser: Browser; context: BrowserContext; settleMs?: number }, run: () => Promise<void>) {
  const problems: string[] = [];
  const contexts = [context];
  const watches = [watchContext(context, problems)];
  // A context the test makes itself (browser.newContext) is watched from its start; its watch's setup is
  // awaited with the others afterwards.
  const watchNew = (created: BrowserContext) => {
    const watch = watchContext(created, problems);
    watch.catch(() => {});
    contexts.push(created);
    watches.push(watch);
  };
  browser.on("context", watchNew);
  try {
    await watches[0];
    await run();
  } finally {
    browser.off("context", watchNew);
  }
  await Promise.all(watches);
  await settleCalls(contexts, problems, settleMs);
  return problems;
}

/** Waits up to `settleMs` for the calls still on their way in `contexts`; each one still unanswered then is a problem. */
async function settleCalls(contexts: BrowserContext[], problems: string[], settleMs: number) {
  const deadline = Date.now() + settleMs;
  let pending = await pendingCalls(contexts);
  while (pending.length && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    pending = await pendingCalls(contexts);
  }
  for (const call of pending) problems.push(`no answer ${settleMs / 1000} s after the test: ${call}`);
}

/**
 * A context of its own, watched by the API guard from its start, and one page on it: a page a spec's tests share
 * (harness.ts guardedSharedPage). `check()` waits for the page's calls still on their way, hands `judge` what the guard
 * found since the last check, and starts again; `close()` ends the context.
 */
export async function sharedPageGuard(browser: Browser, options: Parameters<Browser["newContext"]>[0], judge: (problems: string[]) => void) {
  const problems: string[] = [];
  const context = await browser.newContext(options);
  await watchContext(context, problems);
  const page = await context.newPage();
  return {
    page,
    async check(settleMs = SETTLE_MS) {
      await settleCalls([context], problems, settleMs);
      judge(problems.splice(0));
    },
    close: () => context.close()
  };
}
