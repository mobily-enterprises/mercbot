import { computed, onScopeDispose, ref, watch } from "vue";
import { pageMatchesMedia } from "@/browser.js";

// A bot thinking or working on a reply is lively (D-228, the person's request): its face plays tricks, one after
// another with a rest between, never the same twice in a row, and the status line's "Thinking it over" rolls through
// other thinking words. Only transforms and opacity move, so nothing around them shifts; none of it plays for someone
// who asks for less motion (checked before each trick and each word; the CSS stops any already playing).

/** The tricks a thinking face plays, each drawn by MercbotAvatar's `mb-face--trick-<name>`, and how long each takes. */
export const TRICKS = Object.freeze({ backflip: 1000, spin: 800, bounce: 900, wobble: 800, twirl: 900, hop: 600 });
const TRICK_NAMES = Object.keys(TRICKS);
/** The first trick comes soon after the thinking starts; then each rests 1.2 to 2.8 seconds before the next. */
const FIRST_MS = 400;
const REST_MS = 1200;
const REST_SPREAD_MS = 1600;

const stillMotion = () => pageMatchesMedia("(prefers-reduced-motion: reduce)");

/**
 * The next trick: any but the one just played.
 * @param {string | null} previous
 * @param {() => number} random
 */
export function nextTrick(previous, random = Math.random) {
  const choices = TRICK_NAMES.filter((name) => name !== previous);
  return choices[Math.floor(random() * choices.length)];
}

/**
 * The trick a face plays now (its name), or null between tricks and while it isn't thinking. Outside a browser it
 * plays none.
 * @param {() => boolean} thinking whether the face is thinking or working on a reply
 */
export function useFaceTricks(thinking) {
  const trick = ref(null);
  let timer = null;
  let last = null;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    trick.value = null;
  };
  const after = (ms, then) => {
    timer = setTimeout(then, ms);
  };
  function play() {
    if (!thinking() || stillMotion()) {
      stop();
      return;
    }
    last = nextTrick(last);
    trick.value = last;
    after(TRICKS[last], () => {
      trick.value = null;
      after(REST_MS + Math.random() * REST_SPREAD_MS, play);
    });
  }
  if (typeof window !== "undefined") {
    watch(thinking, (on) => {
      stop();
      if (on && !stillMotion()) after(FIRST_MS, play);
    }, { immediate: true });
  }
  onScopeDispose(stop);
  return trick;
}

/** What the status line says while a bot thinks it over, before its run names a step, and the words it rolls to. */
export const THINKING_WORDS = Object.freeze(["Thinking it over", "Pondering", "Mulling it over", "Working it out", "Connecting the dots", "Putting it together"]);
const WORD_MS = 2400;

/**
 * The words a status line shows: "Thinking it over" (the page's own words) and "Thinking it over…" (the server's, as a
 * run starts) roll through THINKING_WORDS, each with the status's ellipsis (`rolling`, `words`, `word`, and `index`, the
 * word shown); any other status is shown as it is, a long think that says how long too.
 * @param {() => string} status
 */
export function useThinkingWords(status) {
  const index = ref(0);
  const rolling = ref(false);
  let timer = null;
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  if (typeof window !== "undefined") {
    watch(status, (value) => {
      stop();
      index.value = 0;
      rolling.value = (value === THINKING_WORDS[0] || value === `${THINKING_WORDS[0]}…`) && !stillMotion();
      if (!rolling.value) return;
      timer = setInterval(() => {
        if (stillMotion()) {
          rolling.value = false;
          index.value = 0;
          stop();
          return;
        }
        index.value = (index.value + 1) % THINKING_WORDS.length;
      }, WORD_MS);
    }, { immediate: true });
  }
  onScopeDispose(stop);
  const words = computed(() => THINKING_WORDS.map((thought) => (status().endsWith("…") ? `${thought}…` : thought)));
  const word = computed(() => (rolling.value ? words.value[index.value] : status()));
  return { rolling, index, words, word };
}

/** How long each of several working bots holds the status line before the next takes its turn. */
export const TURN_MS = 3200;

/**
 * Whose turn it is on the status line, of `count` working bots: 0, 1, … again, a turn every TURN_MS while there are
 * several; always 0 for one or none. The turns go on for someone who asks for less motion: only their movement stops.
 * @param {() => number} count
 */
export function useTurns(count) {
  const turn = ref(0);
  let timer = null;
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  if (typeof window !== "undefined") {
    watch(() => count() > 1, (several) => {
      stop();
      turn.value = 0;
      if (several) timer = setInterval(() => { turn.value += 1; }, TURN_MS);
    }, { immediate: true });
  }
  onScopeDispose(stop);
  return computed(() => (count() > 1 ? turn.value % count() : 0));
}
