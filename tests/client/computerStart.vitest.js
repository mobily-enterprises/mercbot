import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { media, rule, stylesOf } from "./componentStyles.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// What a chat's computer's live view says while the computer starts (D-280; the owner, 7 Dec: "This screen is VERY
// static, it looks broken. And it's taking a while — we need a specific message if it's a cold start"): the phase its
// server says, the time since the start began by the server's clock counted on by a clock the test moves, that it's
// starting from cold and for about how long, that it's taking longer than usual with Retry and Report a problem, a
// failure's own words, and what it says when its stream is refused (Production, 7 Dec: tickets given on one server
// and refused on another, the view silent on "Starting the desktop…" meanwhile). The routes and noVNC are stand-ins.
const calls = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      calls.push([options.method || "GET", url, options.body]);
      return {};
    }
  })
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { surface }) => `/${surface}${path}` })
}));
vi.mock("@novnc/novnc", () => ({ default: class { addEventListener() {} disconnect() {} } }));
vi.mock("../../src/components/mercbot/sharedScreen.js", () => import("./sharedScreenDouble.js"));
const { resetShownScreen } = await import("./sharedScreenDouble.js");
const extensions = vi.hoisted(() => ({ reportProblem: null }));
vi.mock("../../src/components/mercbot/extensions.js", () => ({ default: extensions }));
const { STREAM_TRIES, useComputerStream } = await import("../../src/components/mercbot/computerApi.js");
const { coldWords, problemReport, startWords, useStartClock } = await import("../../src/components/mercbot/computerStart.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { default: MercbotVncScreen } = await import("../../src/components/mercbot/MercbotVncScreen.vue");

const T0 = Date.parse("2026-12-07T09:00:00.000Z");
/** The server's start under way, `seconds` after it began, as computerStarts.js shows it; `extra` changes any of it. */
const startAt = (seconds, extra = {}) => ({
  id: "31",
  phase: "desktop",
  step: 3,
  steps: 4,
  cold: false,
  startedAt: new Date(T0).toISOString(),
  now: new Date(T0 + seconds * 1000).toISOString(),
  expectedMinutes: null,
  boundMs: 60000,
  retrying: false,
  failed: false,
  error: "",
  ...extra
});
const OPEN = { status: "open", attempt: 1 };
const wordsOf = (start, elapsedMs, extra = {}) => startWords({ start, awake: false, heard: true, link: OPEN, elapsedMs, tries: STREAM_TRIES, ...extra });

beforeEach(() => {
  calls.length = 0;
  extensions.reportProblem = null;
  setCurrentHome("rossi");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a computer starting says the phase its server is in", () => {
  it("says each phase in its words, with its step", () => {
    const said = ["waking", "sandbox", "desktop", "tools"].map((phase, at) => {
      const words = wordsOf(startAt(5, { phase, step: at + 1 }), 5000);
      return `${words.title} ${words.step}`;
    });
    expect(said).toEqual([
      "Waking the computer… Step 1 of 4",
      "Starting its sandbox… Step 2 of 4",
      "Starting the desktop… Step 3 of 4",
      "Preparing its tools… Step 4 of 4"
    ]);
  });

  it("says it's connecting to the screen once the computer is awake", () => {
    expect(wordsOf(startAt(5), 5000, { awake: true }).title).toBe("Connecting to the screen…");
  });
});

describe("the time since a start began", () => {
  it("is the server's, counted on a second at a time by this page's clock", async () => {
    vi.useFakeTimers({ now: T0 + 500000 });
    const start = ref(startAt(42));
    const scope = effectScope();
    const clock = scope.run(() => useStartClock(start));
    const seen = [clock.elapsedMs.value];
    vi.advanceTimersByTime(3000);
    seen.push(clock.elapsedMs.value);
    start.value = startAt(100);
    await nextTick();
    seen.push(clock.elapsedMs.value);
    vi.advanceTimersByTime(1000);
    seen.push(clock.elapsedMs.value);
    scope.stop();
    expect(seen).toEqual([42000, 45000, 100000, 101000]);
    expect(wordsOf(startAt(45), 45000).elapsed).toBe("0:45");
    expect(wordsOf(startAt(125), 125000).elapsed).toBe("2:05");
  });

  it("isn't counted for a start that failed", async () => {
    vi.useFakeTimers({ now: T0 });
    const scope = effectScope();
    const clock = scope.run(() => useStartClock(ref(startAt(42, { failed: true, error: "No." }))));
    vi.advanceTimersByTime(5000);
    scope.stop();
    expect(clock.elapsedMs.value).toBe(0);
  });
});

describe("a cold start", () => {
  it("says it's starting from cold and how long that usually takes, measured", () => {
    expect(wordsOf(startAt(20, { cold: true, expectedMinutes: 2, boundMs: 120000 }), 20000).note)
      .toBe("Starting this chat's computer from cold — this usually takes about 2 minutes.");
    expect(coldWords(1)).toBe("Starting this chat's computer from cold — this usually takes about 1 minute.");
  });

  it("says it can take a few minutes, with no number, while too few starts are measured", () => {
    expect(wordsOf(startAt(20, { cold: true, boundMs: 120000 }), 20000).note).toBe("Starting this chat's computer from cold — this can take a few minutes.");
  });

  it("a warm start says nothing of cold", () => {
    expect(wordsOf(startAt(20), 20000).note).toBe("");
  });
});

describe("a start past its time", () => {
  it("says it's taking longer than usual, keeps its phase, and offers Retry and Report a problem", async () => {
    const start = startAt(150, { cold: true, expectedMinutes: 2, boundMs: 120000 });
    resetShownScreen({ start, heard: true });
    const { html, text } = await rendered(MercbotVncScreen, { chatId: "9" });
    expect(text).toBe("Starting the desktop… Step 3 of 4 · 2:30 This is taking longer than usual. Retry Report a problem");
    expect([Boolean(buttonNamed(html, "Retry")), Boolean(buttonNamed(html, "Report a problem"))]).toEqual([true, true]);
  });

  it("isn't late a moment before its time", () => {
    expect(wordsOf(startAt(120, { cold: true, expectedMinutes: 2, boundMs: 120000 }), 120000).overrun).toBe(false);
  });

  it("says it's starting it again once a Retry took it", async () => {
    resetShownScreen({ start: startAt(150, { retrying: true }), heard: true });
    const { text } = await rendered(MercbotVncScreen, { chatId: "9" });
    expect(text).toBe("Starting it again… Step 3 of 4 · 2:30");
  });

  it("Report a problem hands a copy's form the chat, the step, the time and the error, or opens the help", async () => {
    const reported = [];
    extensions.reportProblem = (report) => reported.push(report);
    resetShownScreen({ start: startAt(150), heard: true });
    await rendered(MercbotVncScreen, { chatId: "9" }, (setup) => setup.report());
    expect(reported).toEqual([
      "This chat's computer is taking longer than usual to start (chat 9).\nIt was at: Starting the desktop.\nTime since it began: 2:30."
    ]);
    expect(problemReport({ chatId: "9", title: "Starting its sandbox…", elapsed: "0:40", error: "The bot's browser didn't start." }))
      .toBe("This chat's computer didn't start (chat 9).\nIt was at: Starting its sandbox.\nTime since it began: 0:40.\nIt said: The bot's browser didn't start.");
    extensions.reportProblem = null;
    const opened = [];
    vi.stubGlobal("window", { open: (...args) => opened.push(args) });
    await rendered(MercbotVncScreen, { chatId: "9" }, (setup) => setup.report());
    expect(opened).toEqual([["/help/troubleshooting#the-computer-is-taking-a-long-time-to-start", "_blank", "noopener"]]);
  });
});

describe("Retry", () => {
  it("asks the chat's computer for its start again, by the start's id", async () => {
    const { computerApi } = await import("../../src/components/mercbot/computerApi.js");
    await computerApi.retry("9", 31);
    expect(calls).toEqual([["POST", "/api/w/rossi/chats/9/computer/retry", { start: "31" }]]);
  });
});

describe("a start that failed", () => {
  it("says the server's own words, with Retry and Report a problem, never endless progress", async () => {
    resetShownScreen({ heard: true });
    const { html, text } = await rendered(MercbotVncScreen, { chatId: "9", problem: "The bot's browser didn't answer (its control extension)." });
    expect(text).toBe("The computer didn't start. The bot's browser didn't answer (its control extension). Retry Report a problem");
    expect(html.includes("mb-vnc__progress")).toBe(false);
  });
});

describe("the start's one moving part", () => {
  const css = stylesOf("MercbotVncScreen.vue");
  /** The rules outside every @media block. */
  const always = css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/gu, "");
  /** The bar's keyframes, as one stylesheet of their own: a rule each for `from` and `to`. */
  const frames = /@keyframes mb-vnc-progress\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/u.exec(css)?.[1] ?? "";

  it("is there only while the screen isn't showing, and moves by transform alone", async () => {
    resetShownScreen({ start: startAt(5), heard: true });
    const starting = await rendered(MercbotVncScreen, { chatId: "9" });
    resetShownScreen({ state: "awake", heard: true, connected: true });
    const showing = await rendered(MercbotVncScreen, { chatId: "9" });
    expect([starting.html.match(/role="progressbar"/gu)?.length ?? 0, showing.html.includes("progressbar")]).toEqual([1, false]);
    expect(rule(always, ".mb-vnc__progress-bar").animation).toBe("mb-vnc-progress 1.8s cubic-bezier(0.2, 0, 0, 1) infinite");
    expect([rule(frames, "from"), rule(frames, "to")]).toEqual([{ transform: "translateX(-100%)" }, { transform: "translateX(250%)" }]);
  });

  it("is still with reduced motion, and paused while the tab is hidden", () => {
    expect(rule(media(css, "(prefers-reduced-motion: reduce)"), ".mb-vnc__progress-bar")).toEqual({ animation: "none", transform: "translateX(75%)" });
    expect(rule(css, ".mb-vnc__progress--paused .mb-vnc__progress-bar")).toEqual({ "animation-play-state": "paused" });
  });
});

describe("a live view whose stream is refused", () => {
  beforeEach(() => {
    FakeEvents.opened = [];
    vi.stubGlobal("EventSource", FakeEvents);
  });

  /** The view's stream on chat 9, its first `refused` connections refused (their ticket given by another server). */
  async function refusedTimes(refused) {
    const scope = effectScope();
    const stream = scope.run(() => useComputerStream(ref("9"), ref(true)));
    const seen = [];
    for (let time = 0; time < refused; time += 1) {
      await streamsOpened();
      await FakeEvents.opened.at(-1).send("error", {});
      seen.push({ ...stream.link.value });
    }
    await streamsOpened();
    return { scope, stream, seen };
  }

  it("opens it again at once with a fresh ticket, saying it's trying again and which attempt", async () => {
    const { scope, stream, seen } = await refusedTimes(2);
    expect(seen).toEqual([{ status: "connecting", attempt: 2 }, { status: "connecting", attempt: 3 }]);
    expect(FakeEvents.opened.length).toBe(3);
    expect(startWords({ start: null, awake: false, heard: false, link: stream.link.value, elapsedMs: 0, tries: STREAM_TRIES }).title)
      .toBe("Couldn't connect to this chat's computer — trying again (attempt 3 of 6)");
    await FakeEvents.opened.at(-1).send("state", { state: "awake" });
    expect([stream.state.value, stream.link.value]).toEqual(["awake", { status: "open", attempt: 3 }]);
    scope.stop();
  });

  it("stops after 6 attempts and says it couldn't connect, with Retry, which tries afresh", async () => {
    const { scope, stream } = await refusedTimes(6);
    expect([stream.link.value, FakeEvents.opened.length]).toEqual([{ status: "refused", attempt: 6 }, 6]);
    resetShownScreen({ heard: false, link: stream.link.value });
    const { text } = await rendered(MercbotVncScreen, { chatId: "9" });
    expect(text).toBe("Couldn't connect to this chat's computer. Retry");
    stream.reconnect();
    await streamsOpened();
    expect([stream.link.value, FakeEvents.opened.length]).toEqual([{ status: "connecting", attempt: 1 }, 7]);
    scope.stop();
  });

  it("takes the computer's state from its wake's answer before the stream has spoken, and not after", async () => {
    const { scope, stream } = await refusedTimes(1);
    stream.learned({ state: "awake", url: "", error: "" });
    const first = [stream.state.value, stream.heard.value];
    await FakeEvents.opened.at(-1).send("state", { state: "waking" });
    stream.learned({ state: "awake", url: "", error: "" });
    expect([first, stream.state.value]).toEqual([["awake", true], "waking"]);
    scope.stop();
  });
});
