import { computed, onScopeDispose, provide, ref, shallowRef, toValue, watch } from "vue";
import { shellPreferences } from "./shellPreferences.js";
import { cameBack, showsWhileAway, whileAwaySummary } from "./whileAway.js";

// How often a page in sight notes the device seen: often enough for 8 hours, seldom enough for the device's storage. A
// computer waking from sleep with the page in sight finds the gap on its next note.
const NOTE_EVERY_MS = 5 * 60 * 1000;

/** The key the shell provides whether the page opened back after time away under: Mercbot is found asleep then. */
export const BACK_AFTER_AWAY_KEY = Symbol("mercbot.back-after-away");

/**
 * While you were away kept live (whileAway.js): the device notes when it was last seen (`shellPreferences.lastSeen`, kept
 * like the shell's other choices) as the page opens, while it's in sight, and as it's hidden; coming back to it 8 hours
 * or more after that, the person is back. The card then opens the next time Mercbot's own chat is open in amazing mode,
 * once the home's accounts, apps and recurring tasks are read (a part that can't be read is left out), and shows there
 * each time that chat is open until it's closed or Mark all seen is pressed, until the next time away. Its rooms follow the
 * waiting model live, so a room visited leaves it; with nothing waiting anywhere it shows nothing.
 * @param {{
 *   amazing: import("vue").MaybeRefOrGetter<boolean>,
 *   place: import("vue").MaybeRefOrGetter<string>,
 *   rooms: import("vue").MaybeRefOrGetter<Array<object>>,
 *   chats: import("vue").MaybeRefOrGetter<Array<object>>,
 *   me: import("vue").MaybeRefOrGetter<string>,
 *   allSeen: () => void,
 *   load: { plugins: () => Promise<{ plugins: Array<object> }>, apps: () => Promise<object>, tasks: () => Promise<object> },
 *   preferences?: { lastSeen: number },
 *   now?: () => number
 * }} options `place` amazingPlaces.js's place open; `rooms` the waiting model's rooms (useWaitingMarks `rooms`); `allSeen`
 *   its Mark all seen
 */
export function useWhileAway({ amazing, place, rooms, chats, me, allSeen, load, preferences = shellPreferences, now = () => Date.now() }) {
  // When the person was last seen before coming back (ms), while the card is due or showing; 0 otherwise.
  const since = ref(0);
  // What the card shows besides the rooms, read once each time back: null until read.
  const extras = shallowRef(null);
  let reading = false;

  /** The device seen now: back if it was last seen 8 hours or more ago. */
  function check() {
    const at = now();
    if (cameBack(preferences.lastSeen, at)) {
      since.value = Number(preferences.lastSeen);
      extras.value = null;
    }
    preferences.lastSeen = at;
  }

  const due = computed(() => showsWhileAway({ back: since.value > 0, amazing: Boolean(toValue(amazing)), place: toValue(place) }));
  watch(() => [due.value, since.value], async ([shows]) => {
    if (!shows || extras.value || reading) return;
    reading = true;
    const read = since.value;
    const [plugins, apps, tasks] = await Promise.allSettled([load.plugins(), load.apps(), load.tasks()]);
    reading = false;
    // Closed meanwhile, or away again: this reading is no one's.
    if (since.value !== read) return;
    const value = (result) => (result.status === "fulfilled" ? result.value : null);
    extras.value = { plugins: value(plugins)?.plugins ?? null, apps: value(apps), tasks: value(tasks) };
  }, { immediate: true });

  const summary = computed(() => whileAwaySummary({
    rooms: toValue(rooms) || [], chats: toValue(chats) || [], me: toValue(me), since: since.value, ...(extras.value || {})
  }));
  const open = computed(() => due.value && Boolean(extras.value) && !summary.value.empty);

  /** Closed (its ×, Back, Escape): gone until the next time away. */
  function close() {
    since.value = 0;
    extras.value = null;
  }
  /** Mark all seen: every room seen, here and on every device, and the card gone. */
  function markAllSeen() {
    allSeen();
    close();
  }

  // readable-check: allow method-probe - platform object: there is no page outside a browser
  if (typeof document !== "undefined") {
    const seenNow = () => {
      preferences.lastSeen = now();
    };
    const onVisibility = () => (document.visibilityState === "visible" ? check() : seenNow());
    const timer = setInterval(() => document.visibilityState === "visible" && check(), NOTE_EVERY_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", seenNow);
    onScopeDispose(() => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", seenNow);
    });
    check();
  }
  // Back after time away, as the page opens (J15): Mercbot is found asleep, and wakes with a stretch at the first touch.
  provide(BACK_AFTER_AWAY_KEY, since.value > 0 && Boolean(toValue(amazing)));

  return { open, summary, check, close, markAllSeen };
}
