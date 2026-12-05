import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// A bot's voice memo inside a phone app (D-251): its file's address is a signed link, "" until it comes
// (serverAddress.js), so the memo takes it when it comes and plays from it; asked to play before it has come, it says
// so. Signing is a stand-in that answers when the test says; the browser's audio notes the address it's given.
const signing = vi.hoisted(() => ({ asked: [], answer: null }));
vi.mock("@jskit-ai/http-web/client", async (importOriginal) => ({
  ...(await importOriginal()),
  signedUrls: (paths) => {
    signing.asked.push(...paths);
    return new Promise((resolve) => { signing.answer = () => resolve(new Map(paths.map((path) => [path, "https://server.example/api/session/link/1"]))); });
  }
}));
// Each test's own page: the links serverAddress.js keeps are the page's, so each test starts with none.
async function memoOnPage() {
  vi.resetModules();
  (await import("../../src/components/mercbot/homeApi.js")).setCurrentHome("rossi");
  const { default: MercbotVoiceMemo } = await import("../../src/components/mercbot/MercbotVoiceMemo.vue");
  return bareMount(MercbotVoiceMemo, { botId: "7", chatId: "9", memo: MEMO });
}

const MEMO = { path: "/files/chat/Voice/memo-1.webm", seconds: 12, waveform: [0.2, 0.5], words: "Dinner's at eight." };
let audio = null;
beforeEach(() => {
  signing.asked = [];
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  vi.stubGlobal("Audio", class {
    paused = true;
    currentTime = 0;
    played = [];
    constructor(src) {
      this.src = src ?? "";
      audio = this;
    }
    addEventListener() {}
    pause() {}
    play() {
      this.played.push(this.src);
      return Promise.resolve();
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a voice memo inside a phone app", () => {
  it("takes its signed link when it comes, and plays from it", async () => {
    const memo = await memoOnPage();
    expect([audio.src, signing.asked]).toEqual(["", ["/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FVoice%2Fmemo-1.webm&chat=9&bot=7"]]);
    signing.answer();
    await promiseSteps();
    await nextTick();
    memo.setup.toggle();
    await promiseSteps();
    expect([audio.src, audio.played, memo.setup.problem]).toEqual([
      "https://server.example/api/session/link/1", ["https://server.example/api/session/link/1"], ""
    ]);
    memo.unmount();
  });

  it("says it's still on its way when Play is pressed before its link has come, and plays nothing", async () => {
    const memo = await memoOnPage();
    memo.setup.toggle();
    await promiseSteps();
    expect([audio.played, memo.setup.problem]).toEqual([[], "This memo is still on its way. Try again in a moment."]);
    memo.unmount();
  });
});
