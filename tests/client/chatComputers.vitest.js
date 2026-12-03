import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { computerLine, resetComputersLine } from "../../src/components/mercbot/chatView.js";
import { MERCBOT_CHAT_KEY } from "../../src/components/mercbot/shellChat.js";

// A chat's computer (D14, D16, D-197; the owner: "The UI needs to be clear about this, and users must be able to take
// over still"): each chat has one, "This chat's computer", run by the chat's leader bot; who can watch it and use
// what's signed in on it; what is; Watch always, Take over while nobody has control, Hand back while you have it, and
// whom to wait for while someone else has it. Then the live view's header and its control bar. The statuses are a
// stand-in that notes each read and answers what the server would; the live view's screen stream is never opened.
const computer = vi.hoisted(() => ({ reads: [], answers: new Map() }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return {
    computerApi: {
      // By chat id: a status, an Error it fails with, or none (it never comes).
      status: (chatId) => {
        computer.reads.push(chatId);
        const answer = computer.answers.get(chatId);
        if (answer instanceof Error) return Promise.reject(answer);
        return answer ? Promise.resolve(answer) : new Promise(() => {});
      },
      wake: () => Promise.resolve({})
    },
    useComputerStream: () => ({ state: ref("awake"), url: ref(""), error: ref("") }),
    afterStateChange: () => ""
  };
});
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { name: "MercbotVncScreen", render: () => null } }));

const { default: MercbotChatComputer } = await import("../../src/components/mercbot/MercbotChatComputer.vue");
const { default: MercbotChatComputers } = await import("../../src/components/mercbot/MercbotChatComputers.vue");
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
/**
 * A component's HTML, rendered with the app's Vuetify, its apostrophes and quotes as written, without scoped styles'
 * marks. A server renders a component once, as it starts; with `afterReads`, it renders once what that component (and
 * only it) asked for as it started has come, as a browser shows it a moment later.
 */
async function rendered(component, props, { afterReads = null } = {}) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.provide(MERCBOT_CHAT_KEY, { appendMessages: () => {}, reportFailure: () => {} });
  if (afterReads) app.mixin({ serverPrefetch() { return this.$.type === afterReads ? settled() : undefined; } });
  return (await renderToString(app)).replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replace(/ data-v-[0-9a-f]+/gu, "");
}
/** The words on screen, without tags, spaces collapsed. */
const text = (html) => html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
/** Each button, in order: its words and whether it's disabled. */
const buttons = (html) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/gu)]
  .map(([, attributes, inside]) => ({ text: text(inside), disabled: /\sdisabled(?=[\s>=]|$)/u.test(attributes) }));
const button = (html, words) => buttons(html).find((entry) => entry.text === words);
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false };
const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const KITCHEN = { id: "9", kind: "public", title: "Kitchen reno", directBotId: null, people: [ANNA, BEN], bots: [CHEF, SHOPPER], leaderBotId: "8" };
const SECRET = { ...KITCHEN, id: "10", kind: "private", title: "Anna's birthday" };
const status = (extra = {}) => ({ state: "awake", url: "", error: "", signIns: [], control: null, ...extra });

beforeEach(() => {
  computer.reads = [];
  computer.answers = new Map();
});

describe("a chat's computer", () => {
  const computers = (props, options) => rendered(MercbotChatComputers, { me: "2", homeName: "Rossi family", ...props }, options);
  const nameIn = (html) => [...html.matchAll(/mb-chat-computer__name">([^<]*)</gu)].map(([, name]) => name);
  const leaderIn = (html) => /mb-chat-computer__leader">([^<]*)</u.exec(html)?.[1];

  it("is one, the chat's, run by its leader, and reads that computer's status", async () => {
    const html = await computers({ chat: KITCHEN });
    expect([nameIn(html), leaderIn(html)]).toEqual([["This chat's computer"], "Run by Shopper"]);
    expect(computer.reads).toEqual(["9"]);
  });

  it("names no one running it in a chat without a leader", async () => {
    const html = await computers({ chat: { ...KITCHEN, leaderBotId: null } });
    expect([nameIn(html), leaderIn(html)]).toEqual([["This chat's computer"], undefined]);
  });

  it("says a chat with no bots doesn't use its computer, and reads nothing", async () => {
    const html = await computers({ chat: { ...KITCHEN, bots: [], leaderBotId: null } });
    expect(text(html)).toBe("No bots in this chat, so its computer isn't used.");
    expect(computer.reads).toEqual([]);
  });

  it("says Loading… until its status comes, with Watch and Take over held", async () => {
    const html = await computers({ chat: KITCHEN });
    expect(text(html)).toContain("Loading…");
    expect(html).not.toContain("Signed in on it");
    expect(button(html, "Take over")).toEqual({ text: "Take over", disabled: true });
    expect(button(html, "Watch")).toEqual({ text: "Watch", disabled: false });
  });

  it("shows its status once it comes, with Take over ready while nobody has control", async () => {
    computer.answers.set("9", status({ signIns: [{ label: "Google", kind: "site" }] }));
    const html = await computers({ chat: KITCHEN }, { afterReads: MercbotChatComputers });
    expect(html).toContain("Awake");
    expect(html).not.toContain("Loading…");
    expect(button(html, "Take over")).toEqual({ text: "Take over", disabled: false });
    expect(text(html)).toContain("Signed in on it Google");
  });

  it("says when its status didn't load, holds Take over, and passes the failure on", async () => {
    const down = Object.assign(new Error("down"), { status: 503 });
    computer.answers.set("9", down);
    const failures = [];
    const html = await computers({ chat: KITCHEN, onFailure: (error) => failures.push(error) }, { afterReads: MercbotChatComputers });
    expect(text(html)).toContain("Its status didn't load.");
    expect(html).not.toContain("Loading…");
    expect(button(html, "Take over")).toEqual({ text: "Take over", disabled: true });
    expect(failures).toEqual([down]);
  });

  it("offers Try again when its status didn't load", async () => {
    computer.answers.set("9", Object.assign(new Error("down"), { status: 503 }));
    const html = await computers({ chat: KITCHEN }, { afterReads: MercbotChatComputers });
    expect(button(html, "Try again")).toEqual({ text: "Try again", disabled: false });
  });
});

describe("an archived chat's computer", () => {
  // An archived chat is read-only (D-101), its computer too: the server refuses waking, taking over and resetting it,
  // so the entry offers only Watch, and Hand back while someone has it, and says why.
  const ARCHIVED = { ...KITCHEN, madeBy: "2", archivedAt: "2026-11-21T10:00:00.000Z" };
  const shown = (props) => rendered(MercbotChatComputer, { chat: ARCHIVED, me: "2", homeName: "Rossi family", canReset: true, ...props });

  it("offers Watch only, and says it can only be watched", async () => {
    const html = await shown({ status: status() });
    expect(buttons(html).map((entry) => entry.text)).toEqual(["Watch"]);
    expect(text(html)).toContain("This chat is archived, so its computer can only be watched.");
  });

  it("while someone has control, offers Hand back to its leader, not Take over", async () => {
    const html = await shown({ status: status({ control: { userId: "1", name: "Anna Rossi", since: "2026-11-22T10:00:00Z" } }) });
    expect(buttons(html).map((entry) => entry.text)).toEqual(["Watch", "Hand back"]);
    expect(text(html)).toContain("Anna has control of this chat's computer. You can hand it back to Shopper.");
    expect(text(html)).not.toContain("take it over");
  });
});

describe("Settings' Reset of your chats' computers", () => {
  it("says how many were reset, or that there was none to reset", () => {
    expect([0, 1, 3].map(resetComputersLine)).toEqual([
      "None of the chats only you are in has a computer to reset",
      "Your chat's computer was reset",
      "Your chats' 3 computers were reset"
    ]);
  });
});

describe("resetting a chat's computer", () => {
  const computers = (props) => rendered(MercbotChatComputers, { me: "2", homeName: "Rossi family", ...props }, { afterReads: MercbotChatComputers });
  const reset = (html) => button(html, "Reset")?.disabled ?? "none";

  it("is for the chat's maker and the home's owners and admins, and in a direct chat for its person", async () => {
    computer.answers.set("9", status());
    expect(reset(await computers({ chat: KITCHEN })), "neither its maker nor a manager").toBe("none");
    expect(reset(await computers({ chat: { ...KITCHEN, madeBy: "2" } })), "its maker").toBe(false);
    expect(reset(await computers({ chat: KITCHEN, manages: true })), "an owner or admin").toBe(false);
    const bens = { ...KITCHEN, title: null, directBotId: "7", madeBy: "2", people: [BEN], bots: [CHEF], leaderBotId: "7" };
    expect(reset(await computers({ chat: bens })), "Ben's own chat with one bot").toBe(false);
    expect(reset(await computers({ chat: bens, me: "1" })), "Anna opening Ben's chat with Chef (it's public)").toBe("none");
    expect(reset(await computers({ chat: bens, me: "1", manages: true })), "an owner or admin").toBe(false);
  });

  // Reset beside Watch and Take over says what it does there, not only in its question (UX pass).
  it("says beside it what it does", async () => {
    computer.answers.set("9", status());
    const html = await computers({ chat: { ...KITCHEN, madeBy: "2" } });
    expect(html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ")).toContain("Reset signs this computer out of everything and closes its pages; the chat and its files stay.");
    expect(await computers({ chat: KITCHEN })).not.toContain("Reset signs this computer out");
  });

  it("is held while someone else has the computer", async () => {
    computer.answers.set("9", status({ control: { userId: "1", name: "Anna Rossi", since: "2026-11-22T10:00:00Z" } }));
    expect(reset(await computers({ chat: KITCHEN, manages: true }))).toBe(true);
  });
});

describe("a chat's computer, as it's shown", () => {
  const shown = (props) => rendered(MercbotChatComputer, { chat: KITCHEN, me: "2", homeName: "Rossi family", ...props });
  const lineIn = (html) => /mb-chat-computer__line">([^<]*)</u.exec(html)?.[1];

  it("says it belongs to the chat, and who can watch it and use what's signed in on it", async () => {
    expect(lineIn(await shown({ status: status() }))).toBe(
      "It belongs to this chat. The chat is public, so everyone in Rossi family can watch it and use what's signed in on it."
    );
    expect(lineIn(await shown({ chat: SECRET, status: status() }))).toBe(
      "It belongs to this chat. Only the chat's members can watch it and use what's signed in on it."
    );
  });

  it("lists what's signed in on it, a coding sign-in marked, or says Nothing yet.", async () => {
    const signedIn = await shown({ status: status({ signIns: [{ label: "Google", kind: "site" }, { label: "GitHub", kind: "coding" }] }) });
    expect([...signedIn.matchAll(/<li>([^<]*)<\/li>/gu)].map(([, label]) => label)).toEqual(["Google", "GitHub (coding)"]);
    expect(signedIn).not.toContain("Nothing yet.");
    expect(text(await shown({ status: status() }))).toContain("Signed in on it Nothing yet.");
  });

  it("while you have control, says so and offers Hand back in place of Take over", async () => {
    const html = await shown({ status: status({ control: { userId: "2", name: "Ben Rossi", since: "2026-11-22T10:00:00Z" } }) });
    expect(text(html)).toContain("Awake · You have control");
    expect(button(html, "Hand back")).toEqual({ text: "Hand back", disabled: false });
    expect(button(html, "Take over")).toBeUndefined();
    expect(html).not.toContain("Wait until");
  });

  it("while someone else has control, says who and offers Take over from them and Hand back to its leader, as the server allows", async () => {
    const html = await shown({ status: status({ control: { userId: "1", name: "Anna Rossi", since: "2026-11-22T10:00:00Z" } }) });
    expect(text(html)).toContain("Anna has control of this chat's computer. You can still take it over, or hand it back to Shopper.");
    expect(button(html, "Take over")).toEqual({ text: "Take over", disabled: false });
    expect(button(html, "Hand back")).toEqual({ text: "Hand back", disabled: false });
    expect(button(html, "Watch")).toEqual({ text: "Watch", disabled: false });
  });
});

describe("the live view of a chat's computer", () => {
  const whose = `Run by Shopper · ${computerLine(KITCHEN, "Rossi family")}`;
  const live = (props) => rendered(MercbotLiveView, { bot: { id: "8", name: "Shopper", color: "#2E7D32", shape: "storm" }, chatId: "9", whose, ...props });

  it("is headed by the chat's computer, who runs it and whose it is", async () => {
    const html = await live({});
    expect(/<p class="mb-live__title">([\s\S]*?)<\/p>/u.exec(html)?.[1]).toBe(
      `<span class="mb-live__name">This chat's computer</span><span class="mb-live__whose">${whose}</span>`
    );
  });

  it("while you have control, says its leader waits until you hand it back, with Hand back", async () => {
    const html = await live({ inControl: true });
    expect(text(html)).toContain("You have control. Shopper waits until you hand it back.");
    expect(button(html, "Hand back")).toEqual({ text: "Hand back", disabled: false });
    expect(button(html, "Take over")).toBeUndefined();
  });

  it("in a chat with no leader, says its bots wait until you hand it back", async () => {
    expect(text(await live({ bot: null, inControl: true }))).toContain("You have control. Its bots wait until you hand it back.");
  });

  it("in an archived chat, says it's only watched, with no Take over", async () => {
    const html = await live({ archived: true });
    expect(text(html)).toContain("Watching · this chat is archived");
    expect(button(html, "Take over")).toBeUndefined();
  });

  it("while you watch, offers Take over", async () => {
    const html = await live({});
    expect(text(html)).toContain("Watching");
    // Held until its screen has connected (as it never does on the server), so a press reaches a screen.
    expect(button(html, "Take over")).toEqual({ text: "Take over", disabled: true });
    expect(button(html, "Hand back")).toBeUndefined();
  });
});
