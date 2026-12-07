import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import extensions from "./extensions.js";

// What a chat's computer's live view says while the computer starts (D-280): the phase its server says it's in (the
// start's own steps, computerStarts.js), the time since the start began by the server's clock, that it's starting from
// cold and how long that usually takes, and, past that, that it's taking longer than usual, with Retry and Report a
// problem.

/** Each phase of a start, in a person's words, as its steps run on the server. */
export const PHASE_WORDS = Object.freeze({
  waking: "Waking the computer",
  sandbox: "Starting its sandbox",
  desktop: "Starting the desktop",
  tools: "Preparing its tools"
});

/** `ms` as minutes and seconds: "0:07", "2:05". */
export function elapsedWords(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** What a cold start says: about how long one usually takes, when that's measured, else that it can take a few minutes. */
export function coldWords(expectedMinutes) {
  if (!expectedMinutes) return "Starting this chat's computer from cold — this can take a few minutes.";
  return `Starting this chat's computer from cold — this usually takes about ${expectedMinutes} minute${expectedMinutes === 1 ? "" : "s"}.`;
}

/**
 * The words of a live view whose screen isn't showing yet: `title` (what's happening now, its phase), `step` ("Step 3
 * of 4"), `elapsed`, `note` (cold, or taking longer than usual) and whether it's `overrun`, which offers Retry and Report
 * a problem. `start` is the server's (computerStarts.js shown), null without one; `awake` the computer started and its
 * screen is connecting; `heard` whether anything has said its state yet; `link` its stream's (useComputerStream).
 * @param {{ start: object | null, awake: boolean, heard: boolean, link: { status: string, attempt: number },
 *   elapsedMs: number, tries: number }} view
 */
export function startWords({ start, awake, heard, link, elapsedMs, tries }) {
  const none = { title: "", step: "", elapsed: "", note: "", overrun: false, retrying: false };
  if (awake) return { ...none, title: "Connecting to the screen…" };
  if (!heard && link.attempt > 1) {
    return { ...none, title: `Couldn't connect to this chat's computer — trying again (attempt ${link.attempt} of ${tries})` };
  }
  if (!heard) return { ...none, title: "Connecting to this chat's computer…" };
  if (!start || start.failed) return { ...none, title: `${PHASE_WORDS.waking}…` };
  const phase = PHASE_WORDS[start.phase] || PHASE_WORDS.waking;
  const shown = { ...none, step: start.step ? `Step ${start.step} of ${start.steps}` : "", elapsed: elapsedWords(elapsedMs) };
  if (start.retrying) return { ...shown, title: "Starting it again…", retrying: true };
  const overrun = elapsedMs > start.boundMs;
  const note = overrun ? "This is taking longer than usual." : start.cold ? coldWords(start.expectedMinutes) : "";
  return { ...shown, title: `${phase}…`, note, overrun };
}

/**
 * What Report a problem says about a start that's late or failed, for whoever reads it: the chat, where the start was,
 * how long it had taken, and what it failed with.
 * @param {{ chatId: string, title: string, elapsed: string, error: string }} problem
 */
export function problemReport({ chatId, title, elapsed, error }) {
  return [
    `This chat's computer ${error ? "didn't start" : "is taking longer than usual to start"} (chat ${chatId}).`,
    ...(title ? [`It was at: ${title.replace(/…$/u, "")}.`] : []),
    ...(elapsed ? [`Time since it began: ${elapsed}.`] : []),
    ...(error ? [`It said: ${error}`] : [])
  ].join("\n");
}

/**
 * Report a problem (D-280): a copy built on Mercbot that takes reports says how (`extensions.reportProblem`, given the
 * report's words); Mercbot's own opens its help on a computer that won't start (`helpPage`), in a tab of its own.
 * @param {string} report
 * @param {string} helpPage
 */
export function reportProblem(report, helpPage) {
  if (extensions.reportProblem) extensions.reportProblem(report);
  else window.open(helpPage, "_blank", "noopener");
}

/**
 * The time since `start` began, by the server's clock (its `startedAt` and `now`), counted on here by this page's own
 * clock, a second at a time while the start is under way, the view is shown and the tab isn't hidden; and whether the
 * tab is `hidden`, when the view's moving parts stop.
 * @param {import("vue").Ref<object | null>} startRef the server's start (computerStarts.js shown), null without one
 */
export function useStartClock(startRef) {
  const elapsedMs = ref(0);
  const hidden = ref(false);
  let received = 0;
  let fromServer = 0;
  let ticker = null;

  const count = () => {
    elapsedMs.value = fromServer + (Date.now() - received);
  };
  function follow() {
    clearInterval(ticker);
    ticker = null;
    const start = startRef.value;
    if (!start?.startedAt || start.failed) {
      elapsedMs.value = 0;
      return;
    }
    count();
    if (!hidden.value) ticker = setInterval(count, 1000);
  }
  watch(startRef, (start) => {
    received = Date.now();
    fromServer = start?.startedAt ? Math.max(0, Date.parse(start.now) - Date.parse(start.startedAt)) : 0;
    follow();
  }, { immediate: true });

  const seen = () => {
    hidden.value = document.visibilityState === "hidden";
    follow();
  };
  onMounted(() => {
    document.addEventListener("visibilitychange", seen);
    seen();
  });
  onBeforeUnmount(() => {
    clearInterval(ticker);
    document.removeEventListener("visibilitychange", seen);
  });
  return { elapsedMs, hidden };
}
