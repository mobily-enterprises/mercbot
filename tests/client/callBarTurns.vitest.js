import { reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// A voice conversation's call bar (useDictation's canCall): a call that can't start (no speech in this browser, or a
// microphone refused) still says "Connecting" until 750 ms from its start, the bar's own wait, on a moved clock; then
// its turns: silence listens again, words are sent trimmed, a reply of several messages is read as one text, its
// mentions as names, a tap on the
// avatar while it speaks interrupts and listens, and End says how long the call lasted. Whether the browser has speech,
// the microphone check (answered when the test says), listening and speaking are stand-ins that note what they're asked.
const voice = vi.hoisted(() => ({ supported: true, checks: [], sessions: [], speeches: [] }));
vi.mock("../../src/components/mercbot/voice.js", () => ({
  UNSUPPORTED: "This browser can't turn speech into text.",
  voiceSupported: () => voice.supported,
  checkMicrophone: () => new Promise((resolve, reject) => voice.checks.push({ resolve, reject })),
  microphoneProblem: (error) => String(error?.message || error),
  voicesFor: () => [],
  listen: (options) => {
    const session = { ...options, aborted: false, abort() { session.aborted = true; } };
    voice.sessions.push(session);
    return session;
  },
  speak: (text, options) => {
    const speech = { text, ...options, stopped: false, stop() { speech.stopped = true; } };
    voice.speeches.push(speech);
    return speech;
  }
}));
vi.mock("@/browser.js", () => ({ pageSpeechSynthesis: () => ({ addEventListener: () => {}, removeEventListener: () => {} }) }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTooltip.vue", () => ({ default: { render: () => null } }));

const { default: MercbotCallBar } = await import("../../src/components/mercbot/MercbotCallBar.vue");
const BOT = { id: "7", name: "Chef", color: "#E65100", shape: "cloud" };

beforeEach(() => Object.assign(voice, { supported: true, checks: [], sessions: [], speeches: [] }));
afterEach(() => vi.useRealTimers());

/** The call bar mounted with props the chat changes, and what it told the chat (`said`, `failed`, `ended`). */
function call(messages = []) {
  const told = { said: [], failed: [], ended: [] };
  const props = reactive({
    bot: BOT, messages,
    onSay: (words) => told.said.push(words),
    onFailed: (reason) => told.failed.push(reason),
    onEnded: (seconds) => told.ended.push(seconds)
  });
  const mounted = bareMountChild(MercbotCallBar, () => props);
  return { props, told, bar: mounted.state, unmount: mounted.unmount };
}

/** A call whose microphone check answered: it's listening. */
async function listening(messages) {
  const started = call(messages);
  voice.checks[0].resolve();
  await promiseSteps();
  return started;
}

describe("a call that can't start", () => {
  it("says a microphone refused 750 ms after the call started, never before", async () => {
    vi.useFakeTimers();
    const started = call();
    voice.checks[0].reject(new Error("Mercbot can't use the microphone. Allow it in the browser's settings."));
    await vi.advanceTimersByTimeAsync(749);
    const before = [...started.told.failed];
    const phase = started.bar().statusText;
    await vi.advanceTimersByTimeAsync(1);
    started.unmount();
    expect([before, phase, started.told.failed]).toEqual([[], "Connecting", ["Mercbot can't use the microphone. Allow it in the browser's settings."]]);
  });

  it("says a microphone refused at once when its check took longer than 750 ms", async () => {
    vi.useFakeTimers();
    const started = call();
    await vi.advanceTimersByTimeAsync(1000);
    voice.checks[0].reject(new Error("No microphone was found."));
    await vi.advanceTimersByTimeAsync(0);
    started.unmount();
    expect(started.told.failed).toEqual(["No microphone was found."]);
  });

  it("says a browser that can't turn speech into text 750 ms after the call started, checking no microphone", async () => {
    vi.useFakeTimers();
    voice.supported = false;
    const started = call();
    await vi.advanceTimersByTimeAsync(749);
    const before = [...started.told.failed];
    await vi.advanceTimersByTimeAsync(1);
    started.unmount();
    expect([before, started.told.failed, voice.checks.length]).toEqual([[], ["This browser can't turn speech into text."], 0]);
  });
});

describe("a call's turns", () => {
  it("listens again after silence, sending nothing", async () => {
    const started = await listening();
    voice.sessions[0].onEnd("   ");
    const after = [started.bar().phase, voice.sessions.length, started.told.said];
    started.unmount();
    expect(after).toEqual(["listening", 2, []]);
  });

  it("sends what the person said, trimmed", async () => {
    const started = await listening();
    voice.sessions[0].onEnd("  What's for dinner?  ");
    const after = [started.bar().phase, started.told.said];
    started.unmount();
    expect(after).toEqual(["thinking", ["What's for dinner?"]]);
  });

  it("reads a reply of several messages aloud as one text, a blank line between them", async () => {
    const started = await listening();
    voice.sessions[0].onEnd("What's for dinner?");
    started.props.messages = [
      { id: "40", kind: "text", authorUserId: "1", body: { text: "What's for dinner?" } },
      { id: "41", kind: "text", authorBotId: "7", body: { text: "Pasta." } },
      { id: "42", kind: "text", authorBotId: "7", body: { text: "With basil." } }
    ];
    await promiseSteps();
    const after = [started.bar().phase, voice.speeches.map((speech) => speech.text)];
    started.unmount();
    expect(after).toEqual(["speaking", ["Pasta.\n\nWith basil."]]);
  });

  it("shows and reads a reply's mentions as names, never their markers", async () => {
    const started = await listening();
    voice.sessions[0].onEnd("Who's cooking?");
    started.props.messages = [
      { id: "41", kind: "text", authorBotId: "7", body: {
        text: "Ask <@person:2>, or <@bot:7> will.", mentions: [{ id: "7", name: "Chef" }], mentionedPeople: [{ id: "2", name: "Ben" }]
      } }
    ];
    await promiseSteps();
    const after = [started.bar().caption, voice.speeches.map((speech) => speech.text)];
    started.unmount();
    expect(after).toEqual(["Ask @Ben, or @Chef will.", ["Ask @Ben, or @Chef will."]]);
  });

  it("stops speaking and listens when the avatar is tapped while it speaks", async () => {
    const started = await listening();
    voice.sessions[0].onEnd("What's for dinner?");
    started.props.messages = [{ id: "41", kind: "text", authorBotId: "7", body: { text: "Pasta." } }];
    await promiseSteps();
    started.bar().interrupt();
    const after = [voice.speeches[0].stopped, started.bar().phase, voice.sessions.length];
    started.unmount();
    expect(after).toEqual([true, "listening", 2]);
  });

  it("goes on listening when the avatar is tapped while it listens", async () => {
    const started = await listening();
    started.bar().interrupt();
    const after = [started.bar().phase, voice.sessions.length, voice.sessions[0].aborted];
    started.unmount();
    expect(after).toEqual(["listening", 1, false]);
  });

  it("ends with the call's length to the nearest whole second", async () => {
    vi.useFakeTimers();
    const short = call();
    await vi.advanceTimersByTimeAsync(61400);
    short.bar().end();
    short.unmount();
    const long = call();
    await vi.advanceTimersByTimeAsync(61600);
    long.bar().end();
    long.unmount();
    expect([short.told.ended, long.told.ended]).toEqual([[61], [62]]);
  });
});
