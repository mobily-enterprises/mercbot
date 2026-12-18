import { reactive } from "vue";

// Notifications are what makes Mercbot usable (the owner, 29 Nov: "the most important thing that happens on mercbot"), so
// while they're off on a device Mercbot says so: it asks as soon as the person opens it, then a bar at the top of the
// shell reminds them, dismissable for an hour at a time, until they're on or the person turns on "Do not remind me
// about notifications being off" for this device (Your account → Notifications).

/** This device's "Do not remind me": the only thing that silences the question and the bar. */
export const NO_REMINDERS_KEY = "mercbot.notify.noReminders";
/** When the bar was last put away on this device, in ms: it comes back an hour later. */
export const DISMISSED_KEY = "mercbot.notify.dismissedAt";
/** Asked in this visit already (sessionStorage): once each time Mercbot is opened and signed in. */
export const ASKED_KEY = "mercbot.notify.asked";
/** How long a put-away bar stays away. */
export const BAR_AGAIN_MS = 60 * 60 * 1000;

const read = (storage, key) => {
  try {
    return globalThis[storage]?.getItem(key) ?? null;
  } catch {
    return null;
  }
};
const write = (storage, key, value) => {
  try {
    if (value === null) globalThis[storage]?.removeItem(key);
    else globalThis[storage]?.setItem(key, value);
  } catch {
    // Storage unavailable: at worst Mercbot asks again.
  }
};

/**
 * What Mercbot says about this device's notifications now: the question (`ask`), the bar at the top (`bar`, never with
 * the question) and which (`what`): "turnOn" (Turn on asks the browser), "install" (an iPhone or iPad, once on the Home
 * Screen) or "blocked" (the browser was told no: its site settings allow them again). Nothing when the server sends
 * none, this browser can't show any, they're on here, the person said not to remind them, or Mercbot is inside another
 * page's frame (a preview), where browsers report them blocked and never let it turn them on. The question waits, and
 * the bar with it, while a dialog a part of the shell holds the page with is open (`held`, shellChat.js), so a first
 * open shows one window at a time.
 * @param {{ enabled: boolean, supported: boolean, needsInstall: boolean, permission: string, registered: boolean,
 *   noReminders: boolean, asked: boolean, dismissedAt: number | null, now: number, framed?: boolean, held?: boolean }} device
 */
export function nudgeFor({ enabled, supported, needsInstall, permission, registered, noReminders, asked, dismissedAt, now, framed = false, held = false }) {
  const none = { ask: false, bar: false, what: "" };
  if (!enabled || noReminders || registered || framed) return none;
  if (!supported && !needsInstall) return none;
  const what = needsInstall ? "install" : permission === "denied" ? "blocked" : "turnOn";
  const ask = !asked && what !== "blocked";
  if (ask && held) return { ...none, what };
  const bar = !ask && (!dismissedAt || now - dismissedAt >= BAR_AGAIN_MS);
  return { ask, bar, what };
}

// readable-check: allow module-state - shared resource: this device's reminder choice and its notifications changing, which Settings writes and the shell's question and bar follow, and whether the question is showing, which the apps tour waits for
export const notifyNudge = reactive({
  noReminders: read("localStorage", NO_REMINDERS_KEY) === "1",
  // Bumped whenever this device's notifications are turned on or off, so the question and the bar look again.
  changes: 0,
  // Whether the question shows, or still may as Mercbot opens (this device not looked at yet): the apps tour waits.
  asking: false
});

/** Turns "Do not remind me about notifications being off" on or off for this device. */
export function setNoReminders(on) {
  notifyNudge.noReminders = Boolean(on);
  write("localStorage", NO_REMINDERS_KEY, on ? "1" : null);
}

/** This device's notifications were turned on or off: the question and the bar look again. */
export function notificationsChanged() {
  notifyNudge.changes += 1;
}

export const askedThisVisit = () => read("sessionStorage", ASKED_KEY) === "1";
export const rememberAsked = () => write("sessionStorage", ASKED_KEY, "1");
export function dismissedAt() {
  const value = Number(read("localStorage", DISMISSED_KEY));
  return Number.isFinite(value) && value > 0 ? value : null;
}
export const rememberDismissed = (now = Date.now()) => write("localStorage", DISMISSED_KEY, String(now));
