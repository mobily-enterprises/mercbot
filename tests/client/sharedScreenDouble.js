import { computed, reactive } from "vue";

// A stand-in for a chat's one live picture (sharedScreen.js), for the views drawn on it: the computer's state, start,
// stream and picture as the test sets them (`shownScreen`, reset by `resetShownScreen`), and what was asked of it.
// Mocked in place of the module: vi.mock(".../sharedScreen.js", () => import("./sharedScreenDouble.js")).

const BLANK = () => ({
  state: "asleep",
  url: "",
  error: "",
  start: null,
  heard: false,
  link: { status: "open", attempt: 1 },
  connected: false,
  failed: false,
  refusal: "",
  here: true,
  shownIn: "",
  asked: []
});

/** The picture as the test says it is. */
export const shownScreen = reactive(BLANK());

/** Every part back to a computer asleep that nothing has said anything of. */
export function resetShownScreen(parts = {}) {
  Object.assign(shownScreen, BLANK(), parts);
}

export const pageDocument = () => null;
export const LINGER_MS = 1000;

/** The picture as the test set it, whatever chat it's of. */
export function useSharedScreen() {
  const part = (name) => computed(() => shownScreen[name]);
  const ask = (what) => (...args) => {
    shownScreen.asked.push([what, ...args]);
    return what === "type" ? shownScreen.connected : undefined;
  };
  return {
    state: part("state"),
    url: part("url"),
    error: part("error"),
    start: part("start"),
    heard: part("heard"),
    link: part("link"),
    connected: part("connected"),
    failed: part("failed"),
    refusal: part("refusal"),
    here: part("here"),
    shownIn: part("shownIn"),
    learned: ask("learned"),
    reconnect: ask("reconnect"),
    retry: ask("retry"),
    type: ask("type"),
    focus: ask("focus")
  };
}
