import { provide, reactive, watch } from "vue";
import { keepCountry, knownCountry, noteCountry } from "./countryStep.js";
import { shellPreferences } from "./shellPreferences.js";

// A preference change Mercbot made when the person asked (the bots' my_preferences): a line in the chat whose
// `body.preferences` carries the new values (theme, accent, reply language, time zone), each as Settings → General keeps
// it. Those settings live on the person's device, so the line is applied by their page, as Settings would: the theme
// through the shell's setTheme (which saves it to the account too), the others in shellPreferences. Only the page of the
// person who asked applies it, and only a line that arrived after the chat was first seen there, once; what the page had
// is kept in memory for the line's Undo (MercbotUndoChip.vue, botUndo.js "preferences"), which puts back only what is
// still as the line set it: a later line's change, or one made in Settings since, stays. The person's country is the
// server's, which Mercbot saved before the line was posted: the page only notes it, and Undo saves the one it had.

/** Provides the page's preference lines to the timeline: `applied(lineId)`, `undone(lineId)`, `undo(lineId)` (async). */
export const PREFERENCE_LINES_KEY = Symbol("mercbot.preferenceLines");

/** @typedef {ReturnType<typeof createPreferenceLines>} PreferenceLines */

/** A page with none (a timeline outside the shell): no line applied, nothing to undo. @type {PreferenceLines} */
export const NO_PREFERENCE_LINES = Object.freeze({ follow: () => {}, undo: () => {}, applied: () => false, undone: () => false });

/** The preferences a line may change, in the order they're applied. */
const PREFERENCE_KEYS = Object.freeze(["theme", "accent", "language", "timeZone", "country"]);

/**
 * @typedef {Record<string, { get: () => string, set: (value: string) => void, putBack?: (value: string) => Promise<void> }>}
 *   PreferenceTargets each preference's value now and its setter, as Settings → General sets it; one the server keeps
 *   (the country) is put back by Undo through `putBack`, which saves it there
 */

/** The person's country as a preference line's target: noted as Mercbot saved it, put back by saving it (countryStep.js). */
export const countryTarget = Object.freeze({ get: knownCountry, set: noteCountry, putBack: keepCountry });

/**
 * The values `preferences` names set through their targets; answers what each one it set was before.
 * @param {Record<string, string> | null | undefined} preferences
 * @param {PreferenceTargets} targets
 * @returns {Record<string, string>}
 */
export function applyPreferences(preferences, targets) {
  const previous = {};
  for (const key of PREFERENCE_KEYS) {
    if (!preferences || !Object.hasOwn(preferences, key) || !targets[key]) continue;
    const before = targets[key].get();
    // One the page didn't know (a country not read yet) has nothing to put back.
    if (before != null) previous[key] = before;
    targets[key].set(preferences[key]);
  }
  return previous;
}

/**
 * Who asked for the line at `index`: the person it names (`body.forUserId`), else the person whose message came last
 * before it, as the tool runs only in that person's own turn. "" when there is none.
 * @param {Array<{ role?: string, authorUserId?: string | number | null, body?: object }>} messages
 * @param {number} index
 */
export function askerOf(messages, index) {
  const named = messages[index]?.body?.forUserId;
  if (named != null) return String(named);
  for (let at = index - 1; at >= 0; at -= 1) {
    if (messages[at].role === "user" && messages[at].authorUserId != null) return String(messages[at].authorUserId);
  }
  return "";
}

const isPreferenceLine = (message) => message.kind === "event" && message.body?.preferences && typeof message.body.preferences === "object";
const newestOf = (messages) => messages.reduce((newest, message) => (message.createdAt && message.createdAt > newest ? message.createdAt : newest), "");

/**
 * The page's preference lines: `follow(chatId, messages)` as a chat's messages change applies each new line the person
 * asked for; `undo(lineId)` puts back what the page had before it, where nothing has changed it since.
 * @param {{ me: () => string, targets: PreferenceTargets }} options
 */
export function createPreferenceLines({ me, targets }) {
  // Each chat's newest message when its messages were first seen: a line no newer was there already (or is an older
  // page read later), and is never applied.
  const seenUpTo = new Map();
  // Each line applied on this page: what it set, what the page had before it, and whether Undo put it back.
  const lines = reactive(new Map());

  function follow(chatId, messages) {
    if (!messages.length) return;
    const key = String(chatId);
    if (!seenUpTo.has(key)) {
      seenUpTo.set(key, newestOf(messages));
      return;
    }
    const after = seenUpTo.get(key);
    messages.forEach((message, index) => {
      const id = String(message.id);
      if (!isPreferenceLine(message) || lines.has(id) || !message.createdAt || message.createdAt <= after) return;
      if (askerOf(messages, index) !== String(me())) return;
      lines.set(id, { set: message.body.preferences, previous: applyPreferences(message.body.preferences, targets), undone: false });
    });
  }

  // The device's preferences go back at once; one the server keeps is saved, and the line is undone once it is, so one
  // that failed can be tried again.
  async function undo(lineId) {
    const line = lines.get(String(lineId));
    if (!line || line.undone) return;
    const unchanged = Object.keys(line.previous).filter((key) => targets[key].get() === line.set[key]);
    const saved = unchanged.filter((key) => targets[key].putBack);
    applyPreferences(Object.fromEntries(unchanged.filter((key) => !saved.includes(key)).map((key) => [key, line.previous[key]])), targets);
    for (const key of saved) await targets[key].putBack(line.previous[key]);
    line.undone = true;
  }

  return {
    follow,
    undo,
    applied: (lineId) => lines.has(String(lineId)),
    undone: (lineId) => Boolean(lines.get(String(lineId))?.undone)
  };
}

/**
 * The shell's preference lines: the open chat's followed as its messages change, and given to its timeline.
 * @param {{ me: () => string, chatId: () => string, messages: import("vue").Ref<object[]>,
 *   theme: { preference: import("vue").Ref<string>, set: (preference: string) => void } }} options
 */
export function usePreferenceLines({ me, chatId, messages, theme }) {
  const preferenceLines = createPreferenceLines({
    me,
    targets: {
      theme: { get: () => theme.preference.value, set: theme.set },
      ...Object.fromEntries(["accent", "language", "timeZone"].map((key) => [key, {
        get: () => shellPreferences[key],
        set: (value) => { shellPreferences[key] = value; }
      }])),
      country: countryTarget
    }
  });
  watch(messages, (list) => chatId() && preferenceLines.follow(chatId(), list), { immediate: true });
  provide(PREFERENCE_LINES_KEY, preferenceLines);
  return preferenceLines;
}
