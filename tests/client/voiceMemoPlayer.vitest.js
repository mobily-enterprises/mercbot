import { nextTick } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { elements, rendered, wordsIn } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";

// A bot's voice memo as it plays: its speed pill goes 1×, 1.5×, 2× and back, the time counts down what's left, Pause
// pauses, the transcript shows and hides under it, and a newer link to its file (inside a phone app a signed link comes
// before each one ends) is taken only while it isn't playing, going on from the same place. The browser's audio is a
// stand-in that plays at once and tells its listeners as the browser does; the file's address is the test's.
const address = vi.hoisted(() => ({ link: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => {
  const { ref } = await import("vue");
  address.link = ref("/api/w/rossi/files/content?path=memo-1.webm&chat=9&bot=7&link=1");
  return { ...(await importOriginal()), fileUrl: () => address.link.value };
});
const { default: MercbotVoiceMemo } = await import("../../src/components/mercbot/MercbotVoiceMemo.vue");

const MEMO = { path: "/files/chat/Voice/memo-1.webm", seconds: 12, waveform: [0.2, 0.5], words: "Dinner's at eight." };
const FIRST = "/api/w/rossi/files/content?path=memo-1.webm&chat=9&bot=7&link=1";
const NEXT = "/api/w/rossi/files/content?path=memo-1.webm&chat=9&bot=7&link=2";
let audio = null;

class StandInAudio {
  paused = true;
  currentTime = 0;
  playbackRate = 1;
  listeners = new Map();
  given = "";
  constructor(src) {
    this.given = src ?? "";
    audio = this;
  }
  // A new address starts the audio from its beginning, as the browser's does.
  get src() {
    return this.given;
  }
  set src(value) {
    this.given = value;
    this.currentTime = 0;
  }
  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), listener]);
  }
  tell(type) {
    for (const listener of this.listeners.get(type) || []) listener();
  }
  play() {
    this.paused = false;
    this.tell("play");
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.tell("pause");
  }
}

beforeEach(() => {
  address.link.value = FIRST;
  vi.stubGlobal("Audio", StandInAudio);
});

/** The memo as it shows once `drive` did what the person would. */
const memo = (drive) => rendered(MercbotVoiceMemo, { botId: "7", chatId: "9", memo: MEMO }, drive);
const speedPill = (html) => wordsIn(html, /aria-label="Playback speed"/u)[0];
const time = (html) => wordsIn(html, /class="mb-memo__time"/u)[0];

describe("a voice memo's speed", () => {
  it("goes 1.5×, 2× and back to 1× with each press, setting how fast the audio plays", async () => {
    const steps = [];
    for (const presses of [0, 1, 2, 3]) {
      const { html } = await memo((setup) => { for (let press = 0; press < presses; press += 1) setup.nextSpeed(); });
      steps.push([speedPill(html), audio.playbackRate]);
    }
    expect(steps).toEqual([["1×", 1], ["1.5×", 1.5], ["2×", 2], ["1×", 1]]);
  });
});

describe("a voice memo's transcript", () => {
  const expand = (html) => elements(html, /class="mb-memo__expand"/u)[0];

  it("is hidden behind Show transcript", async () => {
    const { html } = await memo();
    expect([expand(html)["aria-label"], expand(html)["aria-expanded"], wordsIn(html, /class="mb-memo__transcript"/u)]).toEqual(["Show transcript", "false", []]);
  });

  it("shows the memo's words, with Hide transcript, once shown", async () => {
    const { html } = await memo((setup) => { setup.showTranscript = !setup.showTranscript; });
    expect([expand(html)["aria-label"], expand(html)["aria-expanded"], wordsIn(html, /class="mb-memo__transcript"/u)])
      .toEqual(["Hide transcript", "true", ["Dinner's at eight."]]);
  });
});

describe("a voice memo playing", () => {
  it("shows its whole length before it plays", async () => {
    expect(time((await memo()).html)).toBe("0:12");
  });

  it("counts down what's left as it plays", async () => {
    const { html } = await memo(async (setup) => {
      setup.toggle();
      await promiseSteps();
      audio.currentTime = 5;
      audio.tell("timeupdate");
    });
    expect([time(html), elements(html, /class="mb-memo__play"/u)[0]["aria-label"]]).toEqual(["0:07", "Pause"]);
  });

  it("pauses when Pause is pressed, keeping its place", async () => {
    const { html } = await memo(async (setup) => {
      setup.toggle();
      await promiseSteps();
      audio.currentTime = 5;
      audio.tell("timeupdate");
      setup.toggle();
    });
    expect([audio.paused, time(html), elements(html, /class="mb-memo__play"/u)[0]["aria-label"]]).toEqual([true, "0:07", "Play"]);
  });
});

describe("a newer link to a voice memo's file", () => {
  it("waits while the memo plays, so it never starts over", async () => {
    const shown = bareMount(MercbotVoiceMemo, { botId: "7", chatId: "9", memo: MEMO });
    shown.setup.toggle();
    await promiseSteps();
    audio.currentTime = 5;
    address.link.value = NEXT;
    await nextTick();
    expect([audio.src, audio.currentTime]).toEqual([FIRST, 5]);
    shown.unmount();
  });

  it("is taken when the paused memo plays again, going on from the same place", async () => {
    const shown = bareMount(MercbotVoiceMemo, { botId: "7", chatId: "9", memo: MEMO });
    shown.setup.toggle();
    await promiseSteps();
    audio.currentTime = 5;
    address.link.value = NEXT;
    await nextTick();
    shown.setup.toggle();
    shown.setup.toggle();
    await promiseSteps();
    expect([audio.src, audio.currentTime, audio.paused]).toEqual([NEXT, 5, false]);
    shown.unmount();
  });

  it("is taken at once while the memo isn't playing", async () => {
    const shown = bareMount(MercbotVoiceMemo, { botId: "7", chatId: "9", memo: MEMO });
    address.link.value = NEXT;
    await nextTick();
    expect(audio.src).toBe(NEXT);
    shown.unmount();
  });
});
