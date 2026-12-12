import { describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { promiseSteps } from "./settle.js";
import { rendered } from "./ssrRendered.js";

// A bot's voice memo: Play that can't play (its file gone, a format the browser can't read) says so, instead of a
// button that does nothing. The browser's audio is a stand-in whose play refuses.
const { default: MercbotVoiceMemo } = await import("../../src/components/mercbot/MercbotVoiceMemo.vue");

const MEMO = { path: "/files/chat/Voice/memo-1.webm", seconds: 12, waveform: [0.2, 0.5], words: "Dinner's at eight." };

describe("a voice memo", () => {
  it("says it couldn't play when the browser refuses to play it", async () => {
    setCurrentHome("rossi");
    vi.stubGlobal("Audio", class {
      paused = true;
      addEventListener() {}
      pause() {}
      play() { return Promise.reject(Object.assign(new Error("no supported source"), { name: "NotSupportedError" })); }
    });
    const { html } = await rendered(MercbotVoiceMemo, { botId: "7", chatId: "9", memo: MEMO }, async (setup) => {
      setup.toggle();
      // play()'s refusal comes in as a promise's answer, with no timer.
      await promiseSteps();
    });
    expect(/<p class="mb-memo__problem" role="alert"[^>]*>([^<]*)<\/p>/u.exec(html)?.[1]).toBe("This memo couldn't play. Try again.");
  });
});
