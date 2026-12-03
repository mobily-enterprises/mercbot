import { h, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A voice conversation's call bar (useDictation's canCall): it checks the microphone, then takes turns, listening and
// reading the bot's reply aloud. The microphone check answers when the test says; listening and speaking are stand-ins
// that note each session and end when the test says; the page's speech synthesis notes the listeners it holds.
const voice = vi.hoisted(() => ({ checks: [], sessions: [], speeches: [], listeners: [] }));
vi.mock("../../src/components/mercbot/voice.js", () => ({
  UNSUPPORTED: "This browser can't turn speech into text.",
  voiceSupported: () => true,
  checkMicrophone: () => new Promise((resolve, reject) => voice.checks.push({ resolve, reject })),
  microphoneProblem: (error) => String(error?.message || error),
  voicesFor: () => [],
  listen: (options) => {
    const session = { ...options, aborted: false, abort() { session.aborted = true; } };
    voice.sessions.push(session);
    return session;
  },
  speak: (text, options) => {
    const speech = { text, ...options, stop() {} };
    voice.speeches.push(speech);
    return speech;
  }
}));
vi.mock("@/browser.js", () => ({
  pageSpeechSynthesis: () => ({
    addEventListener: (type, listener) => voice.listeners.push({ type, listener }),
    removeEventListener: (type, listener) => {
      voice.listeners = voice.listeners.filter((entry) => entry.type !== type || entry.listener !== listener);
    }
  })
}));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTooltip.vue", () => ({ default: { render: () => null } }));

const { default: MercbotCallBar } = await import("../../src/components/mercbot/MercbotCallBar.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};
const BOT = { id: "7", name: "Chef", color: "#E65100", shape: "cloud" };

/** The call bar mounted with props the test changes as the chat would; `bar()` is its own functions and refs. */
function mountBar(props) {
  let instance = null;
  const mounted = bareMount({ render: () => h(MercbotCallBar, { ...props, ref: (found) => { if (found) instance = found.$; } }) });
  return { bar: () => instance.setupState, unmount: mounted.unmount };
}

function reset() {
  voice.checks.length = 0;
  voice.sessions.length = 0;
  voice.speeches.length = 0;
  voice.listeners = [];
}

describe("the call bar", () => {
  it("holds no listener on the page's voices once the call ended while the microphone was still being checked", async () => {
    reset();
    const call = mountBar(reactive({ bot: BOT, messages: [] }));
    call.bar().end();
    call.unmount();
    voice.checks[0].resolve();
    await settle();
    expect(voice.listeners).toEqual([]);
    expect(voice.sessions).toEqual([]);
  });

  it("listens again once unmuted, when it was muted while the bot replied", async () => {
    reset();
    const props = reactive({ bot: BOT, messages: [] });
    const call = mountBar(props);
    voice.checks[0].resolve();
    await settle();
    expect(call.bar().phase).toBe("listening");
    voice.sessions[0].onEnd("What's for dinner?");
    expect(call.bar().phase).toBe("thinking");
    call.bar().toggleMute();
    props.messages = [{ id: "41", kind: "text", authorBotId: "7", body: { text: "Pasta." } }];
    await settle();
    expect(voice.speeches.map((speech) => speech.text)).toEqual(["Pasta."]);
    voice.speeches[0].onEnd();
    expect(call.bar().statusText).toBe("Muted");
    call.bar().toggleMute();
    expect(call.bar().statusText).toBe("Listening");
    expect(voice.sessions.length).toBe(2);
    call.unmount();
  });
});

// A reply that fails lands in the chat as an error line ("Couldn't get a reply.", or the server's refusal), and a message
// that didn't send stays marked as failed: the call says the bot couldn't answer, and why, and listens again, never
// "Chef is thinking" for ever.
describe("the call bar when the bot's reply fails", () => {
  async function thinking(messages = []) {
    reset();
    const props = reactive({ bot: BOT, messages });
    const call = mountBar(props);
    voice.checks[0].resolve();
    await settle();
    voice.sessions[0].onEnd("What's for dinner?");
    expect(call.bar().statusText).toBe("Chef is thinking");
    return { props, call };
  }

  it("says the server's reason and listens again when the reply comes back as an error line", async () => {
    const { props, call } = await thinking();
    props.messages = [...props.messages, { id: "error-1", kind: "error", role: "system", body: { text: "This home's plan has no hours left this month." } }];
    await settle();
    expect([call.bar().phase, call.bar().statusText, voice.sessions.length]).toEqual(["listening", "Chef couldn't answer: This home's plan has no hours left this month. Listening", 2]);
    call.unmount();
  });

  it("says only that the bot couldn't answer when the error line has no reason of its own", async () => {
    const { props, call } = await thinking();
    props.messages = [...props.messages, { id: "error-1", kind: "error", role: "system", body: { text: "Couldn't get a reply." } }];
    await settle();
    expect([call.bar().phase, call.bar().statusText]).toEqual(["listening", "Chef couldn't answer. Listening"]);
    call.unmount();
  });

  it("says what was said didn't send and listens again when the message failed", async () => {
    const { props, call } = await thinking();
    const pending = { id: "pending-1", kind: "text", role: "user", body: { text: "What's for dinner?" }, pending: true, failed: false };
    props.messages = [pending];
    await settle();
    expect(call.bar().phase).toBe("thinking");
    props.messages = [{ ...pending, pending: false, failed: true }];
    await settle();
    expect([call.bar().phase, call.bar().statusText]).toEqual(["listening", "What you said didn't send. Listening"]);
    call.unmount();
  });

  it("leaves an error line that was there before it spoke alone, and says nothing more once the person speaks again", async () => {
    const old = { id: "error-0", kind: "error", role: "system", body: { text: "Couldn't get a reply." } };
    const { props, call } = await thinking([old]);
    props.messages = [old, { id: "error-1", kind: "error", role: "system", body: { text: "Couldn't get a reply." } }];
    await settle();
    expect(call.bar().statusText).toBe("Chef couldn't answer. Listening");
    voice.sessions[1].onEnd("And for lunch?");
    expect(call.bar().statusText).toBe("Chef is thinking");
    call.unmount();
  });
});
