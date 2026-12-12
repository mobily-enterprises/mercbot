import { defineComponent, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A bot card's Knowledge (useBotKnowledge.js, D-107) is read again every 2 seconds while a piece is being read or got
// ready, so its progress shows, and no more once nothing is, or once the card leaves its Details tab. The Knowledge
// route is a stand-in answering each read with the next of `answers` (the last again once they run out) and counting
// the reads; the clock is the test's.
const route = vi.hoisted(() => ({ answers: [], reads: 0 }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { knowledge: async () => route.answers[Math.min(route.reads++, route.answers.length - 1)] }
}));
const { useBotKnowledge } = await import("../../src/components/mercbot/useBotKnowledge.js");

const piece = (state, extra = {}) => ({ id: "1", kind: "file", title: "Menu.pdf", state, mode: null, chars: 0, partsDone: 0, partsTotal: 0, problem: null, ...extra });
const known = (one) => ({ pieces: [one], totals: { chars: one.chars, inMindChars: 0, searchedChars: one.chars }, perMessage: { tokens: 0, nano: 0, cachedNano: 0 } });
const READING = known(piece("reading"));
const INDEXING = known(piece("indexing", { chars: 48000, partsDone: 3, partsTotal: 12 }));
const READY = known(piece("ready", { chars: 48000, partsDone: 12, partsTotal: 12 }));

afterEach(() => {
  vi.useRealTimers();
  route.reads = 0;
});

/** Bot 7's card open on `tab`, its Knowledge answering `answers` in turn. */
function card(answers, tab = ref("details")) {
  vi.useFakeTimers();
  route.answers = answers;
  route.reads = 0;
  const shown = bareMount(defineComponent({
    setup: () => useBotKnowledge({ bot: () => ({ id: "7" }), tab, onFailure: () => {} }),
    render: () => null
  }));
  return { shown, tab };
}

/** The reads made by each of `times` (ms since the card opened), in turn. */
async function readsAt(times) {
  const seen = [];
  let now = 0;
  for (const at of times) {
    await vi.advanceTimersByTimeAsync(at - now);
    now = at;
    seen.push(route.reads);
  }
  return seen;
}

describe("a bot's Knowledge open on its card's Details tab", () => {
  it("is read again every 2 seconds, and no more once every piece is ready", async () => {
    const { shown } = card([READING, INDEXING, READY]);
    expect(await readsAt([0, 1999, 2000, 3999, 4000, 10000])).toEqual([1, 1, 2, 2, 3, 3]);
    expect(shown.setup.pieces.map((one) => one.state)).toEqual(["ready"]);
    shown.unmount();
  });

  it("is read no more once the card leaves its Details tab", async () => {
    const { shown, tab } = card([READING]);
    await vi.advanceTimersByTimeAsync(1000);
    tab.value = "library";
    await nextTick();
    await vi.advanceTimersByTimeAsync(10000);
    expect(route.reads).toBe(1);
    shown.unmount();
  });

  it("with nothing being read or got ready, is read once", async () => {
    const { shown } = card([READY]);
    await vi.advanceTimersByTimeAsync(10000);
    expect(route.reads).toBe(1);
    shown.unmount();
  });

  it("with a piece always in mind still getting its parts written, is read once, as it's in mind already", async () => {
    const { shown } = card([known(piece("indexing", { mode: "mind", chars: 9000, partsDone: 1, partsTotal: 4 }))]);
    await vi.advanceTimersByTimeAsync(10000);
    expect(route.reads).toBe(1);
    shown.unmount();
  });
});
