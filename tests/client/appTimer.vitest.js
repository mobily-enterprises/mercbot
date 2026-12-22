import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppTimer from "../../src/components/apps/AppTimer.vue";

// A timer part (D-334): it counts up from `from` (or down to `to`) once a second while the screen shows it, holds still
// at `stop`, and waits while the tab is hidden, catching up when it's seen again. It asks the server nothing: the
// screen's runtime here only evaluates. The clock and the page's visibility are the test's.
const runtime = { evaluate: (setting) => setting };
const START = Date.parse("2026-12-22T10:00:00Z");
const page = { visibilityState: "visible", listeners: new Set() };
const fakeDocument = {
  get visibilityState() {
    return page.visibilityState;
  },
  addEventListener: (type, listener) => type === "visibilitychange" && page.listeners.add(listener),
  removeEventListener: (type, listener) => type === "visibilitychange" && page.listeners.delete(listener)
};
function showTab(state) {
  page.visibilityState = state;
  for (const listener of page.listeners) listener();
}

function mountTimer(node) {
  vi.useFakeTimers({ now: START });
  vi.stubGlobal("document", fakeDocument);
  return bareMountChild(AppTimer, () => ({ node }), { [APP_SCREEN_KEY]: runtime });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  page.visibilityState = "visible";
  page.listeners.clear();
});

describe("an app's timer", () => {
  it("counts up from its start once a second", async () => {
    const timer = mountTimer({ type: "timer", from: "2026-12-22T09:58:55Z" });
    const seen = [timer.state().shows];
    await vi.advanceTimersByTimeAsync(1000);
    seen.push(timer.state().shows);
    expect(seen).toEqual(["1:05", "1:06"]);
    timer.unmount();
  });

  it("shows hours past an hour", () => {
    const timer = mountTimer({ type: "timer", from: "2026-12-22T08:57:57Z" });
    expect(timer.state().shows).toBe("1:02:03");
    timer.unmount();
  });

  it("counts down to its moment and stops at 0:00, setting no more ticks", async () => {
    const timer = mountTimer({ type: "timer", to: "2026-12-22T10:00:02Z" });
    const seen = [timer.state().shows];
    await vi.advanceTimersByTimeAsync(5000);
    seen.push(timer.state().shows);
    expect([...seen, vi.getTimerCount()]).toEqual(["0:02", "0:00", 0]);
    timer.unmount();
  });

  it("holds still at its stop, setting no ticks", async () => {
    const timer = mountTimer({ type: "timer", from: "2026-12-22T09:00:00Z", stop: "2026-12-22T09:30:00Z" });
    await vi.advanceTimersByTimeAsync(3000);
    expect([timer.state().shows, vi.getTimerCount()]).toEqual(["30:00", 0]);
    timer.unmount();
  });

  it("shows 0:00 and sets no ticks before it is started", () => {
    const timer = mountTimer({ type: "timer", from: "", stop: "" });
    expect([timer.state().shows, vi.getTimerCount()]).toEqual(["0:00", 0]);
    timer.unmount();
  });

  it("waits while its tab is hidden and catches up when seen again", async () => {
    const timer = mountTimer({ type: "timer", from: "2026-12-22T10:00:00Z" });
    showTab("hidden");
    const hidden = vi.getTimerCount();
    await vi.advanceTimersByTimeAsync(60000);
    const whileHidden = timer.state().shows;
    showTab("visible");
    expect([hidden, whileHidden, timer.state().shows, vi.getTimerCount()]).toEqual([0, "0:00", "1:00", 1]);
    timer.unmount();
  });

  it("stops ticking and listening when the screen closes", () => {
    const timer = mountTimer({ type: "timer", from: "2026-12-22T10:00:00Z" });
    timer.unmount();
    expect([vi.getTimerCount(), page.listeners.size]).toEqual([0, 0]);
  });

  it("is drawn with its label and time, marked as a timer", async () => {
    vi.useFakeTimers({ now: START });
    const { html, text } = await rendered(AppNode, { node: { type: "timer", label: "Cooking", from: "2026-12-22T09:58:55Z" }, path: "content/0" }, undefined, {
      provide: { [APP_SCREEN_KEY]: { ...runtime, loading: new Set() } }
    });
    expect([text, /role="timer"[^>]*aria-label="Cooking"/u.test(html)]).toEqual(["Cooking 1:05", true]);
  });
});
