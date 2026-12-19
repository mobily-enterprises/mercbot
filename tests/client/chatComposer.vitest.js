import { nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { composerPlaceholder } from "../../src/components/mercbot/composerPlaceholder.js";
import { nextTurn } from "./settle.js";

// The composer's helpers in a chat (D-112): its placeholder, the @ and "/" menus by who's in the chat, and a voice
// conversation, offered only in a direct chat and counted where it was made. The skills and apps routes are stand-ins:
// the skills route answers the person's own skills only for chat "6", as the server does for a Private chat whose one
// person is the caller.
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onBeforeUnmount: () => {} }));
const skillsAsked = vi.hoisted(() => []);
const skillQueries = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    skills: async (chatId, q = "") => {
      skillsAsked.push(chatId);
      skillQueries.push(q);
      const menu = { id: "s1", name: "Weekly menu", description: "Plans the week", own: false };
      const all = chatId === "6" ? [menu, { id: "s2", name: "My budget", description: "Mine", own: true }] : [menu];
      return { skills: all.filter((skill) => skill.name.toLowerCase().startsWith(q.toLowerCase())) };
    }
  }
}));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: { installed: async () => ({ plugins: [{ id: "gmail", name: "Gmail", installed: true, accounts: [{ status: "connected" }] }] }) }
}));
const { mentionBotsOf, soleBotOf, useComposerTokens } = await import("../../src/components/mercbot/useComposerTokens.js");
const { useDictation } = await import("../../src/components/mercbot/useDictation.js");
const { hasSeveral } = await import("../../src/components/mercbot/messageAuthors.js");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false };
const PULSE = { chatBotId: "90", botId: "9", name: "Pulse", color: "#1565C0", shape: "rain", archived: true };
const chatOf = (people, bots) => ({ id: "5", people: people.map((name, at) => ({ userId: String(at + 1), name })), bots });

/** The composer's tokens for `chat`, with a stand-in field whose caret sits at the end of what's typed. */
function composer(chat) {
  const draft = ref("");
  const field = { selectionStart: 0, selectionEnd: 0, focus() {}, setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; } };
  const open = ref(chat);
  const chatId = ref(chat.id);
  const tokens = useComposerTokens({
    draft,
    input: ref(field),
    several: { get value() { return hasSeveral(open.value); } },
    mentionBots: { get value() { return mentionBotsOf(open.value); } },
    chatId
  });
  const type = async (text) => {
    draft.value = text;
    field.selectionStart = field.selectionEnd = text.length;
    tokens.updateMention();
    await nextTurn();
  };
  // Typing on the test's clock: nothing waits.
  const press = (text) => {
    draft.value = text;
    field.selectionStart = field.selectionEnd = text.length;
    tokens.updateMention();
  };
  return { draft, tokens, type, press, open, chatId };
}

describe("the composer's placeholder", () => {
  const choice = (body) => ({ id: "1", kind: "choice", body: { question: "Which?", options: ["A", "B"], ...body } });

  it("invites an answer while the latest card is open for the person looking, and is empty otherwise", () => {
    expect(composerPlaceholder({ messages: [], me: "1" })).toBe("");
    expect(composerPlaceholder({ messages: [choice({})], me: "1" })).toBe("Pick from the card, or tell me in your own words");
    expect(composerPlaceholder({ messages: [choice({ purpose: "bot-name" })], me: "1" })).toBe("Pick a name above, or say whatever's on your mind");
    expect(composerPlaceholder({ messages: [choice({}), choice({ chosen: ["A"] })], me: "1" }), "answered").toBe("");
    expect(composerPlaceholder({ messages: [choice({ for: { id: "1", name: "Anna" } })], me: "1" })).toBe("Pick from the card, or tell me in your own words");
    expect(composerPlaceholder({ messages: [choice({ for: { id: "2", name: "Ben" } })], me: "1" }), "Ben's card").toBe("");
  });

  // A phone's message box shows about 22 characters of it: the long line was cut to "Pick from the card, or".
  it("says it whole on a phone, short enough to fit", () => {
    expect(composerPlaceholder({ messages: [choice({})], me: "1", short: true })).toBe("Pick one, or type");
    expect(composerPlaceholder({ messages: [choice({ purpose: "bot-name" })], me: "1", short: true })).toBe("Pick a name, or type");
  });
});

afterEach(() => vi.useRealTimers());

describe("@ and / in a chat", () => {
  it("offer only the person's apps under @ in a direct chat, and its one bot's skills under /: Mercbot's, since the chat is public", async () => {
    const { tokens, type } = composer({ ...chatOf(["Anna"], [CHEF]), kind: "public", directBotId: "7" });
    await type("@");
    expect(tokens.mentionRows.value.map((row) => row.label)).toEqual(["Gmail"]);
    await type("/");
    expect(tokens.skillRows.value.map((row) => row.name)).toEqual(["Weekly menu"]);
  });

  it("offer under / the skills the server gives for the open chat, asked again when another chat opens", async () => {
    skillsAsked.length = 0;
    const { tokens, type, open, chatId } = composer({ ...chatOf(["Anna", "Ben"], [CHEF]), kind: "private" });
    await type("/");
    expect(tokens.skillRows.value.map((row) => row.name), "a private chat with others: Mercbot's only").toEqual(["Weekly menu"]);
    open.value = { ...chatOf(["Anna"], [CHEF]), id: "6", kind: "private" };
    chatId.value = "6";
    await nextTick();
    await type("");
    await type("/");
    expect(tokens.skillRows.value.map((row) => row.name), "Anna's own private chat: hers too").toEqual(["Weekly menu", "My budget"]);
    expect(skillsAsked).toEqual(["5", "6"]);
  });

  it("ask the server for the skills the typed text finds a moment after typing stops, showing its answer", async () => {
    vi.useFakeTimers();
    skillQueries.length = 0;
    const { tokens, press } = composer({ ...chatOf(["Anna"], [CHEF]), id: "6", kind: "private" });
    press("/");
    await vi.advanceTimersByTimeAsync(0);
    expect(tokens.skillRows.value.map((row) => row.name), "at once as / opens").toEqual(["Weekly menu", "My budget"]);
    press("/m");
    await vi.advanceTimersByTimeAsync(50);
    press("/my");
    await vi.advanceTimersByTimeAsync(50);
    expect(tokens.skillRows.value.map((row) => row.name), "the last answer, narrowed, while typing").toEqual(["My budget"]);
    press("/my b");
    await vi.advanceTimersByTimeAsync(150);
    expect(skillQueries, "one ask for what was typed in a run").toEqual(["", "my b"]);
    expect(tokens.skillRows.value.map((row) => row.name)).toEqual(["My budget"]);
  });

  it("know a chat's one answering bot, an archived one not counted", () => {
    expect(soleBotOf(chatOf(["Anna"], [CHEF, PULSE]))).toBe(CHEF);
    expect(soleBotOf(chatOf(["Anna"], [CHEF, SHOPPER]))).toBe(null);
    expect(soleBotOf(chatOf(["Anna"], [PULSE]))).toBe(null);
  });

  it("offer everyone, the chat's bots (never an archived one) and the person's apps under @ in a chat of several, and no /", async () => {
    const { tokens, type } = composer(chatOf(["Anna", "Ben"], [CHEF, SHOPPER, PULSE]));
    await type("@");
    expect(tokens.mentionRows.value.map((row) => `${row.kind}:${row.label}`)).toEqual(["everyone:everyone", "bot:Chef", "bot:Shopper", "app:Gmail"]);
    await type("@sh");
    expect(tokens.mentionRows.value.map((row) => row.label)).toEqual(["Shopper"]);
    await type("/");
    expect(tokens.slash.value, "several bots: no one bot for a skill").toBe(null);
  });

  it("offer / in a chat of people with exactly one bot, and @ there too", async () => {
    const { tokens, type } = composer(chatOf(["Anna", "Ben"], [CHEF, PULSE]));
    await type("/");
    expect(tokens.skillRows.value.map((row) => row.name)).toEqual(["Weekly menu"]);
    await type("@");
    expect(tokens.mentionRows.value.map((row) => row.label)).toEqual(["everyone", "Chef", "Gmail"]);
  });

  it("send a chosen bot as its marker, and forget the tokens when another chat opens", async () => {
    const { draft, tokens, type, chatId } = composer(chatOf(["Anna", "Ben"], [CHEF, SHOPPER]));
    await type("Ask @");
    tokens.insertMention(tokens.mentionRows.value.find((row) => row.label === "Chef"));
    expect(draft.value).toBe("Ask @Chef ");
    expect(tokens.withMarkers(draft.value)).toBe("Ask <@bot:7> ");
    chatId.value = "6";
    await nextTick();
    expect(tokens.tokens.value).toEqual([]);
  });
});

describe("a voice conversation", () => {
  function dictation() {
    const chatId = ref("5");
    const botId = ref("7");
    const ended = [];
    const voice = useDictation({ draft: ref(""), chatId: () => chatId.value, botId: () => botId.value, focusComposer: () => {}, voiceEnded: (call) => ended.push(call) });
    return { voice, chatId, botId, ended };
  }

  it("is offered only in a direct chat, with its bot", () => {
    const { voice, botId } = dictation();
    expect(voice.canCall.value).toBe(true);
    botId.value = null;
    expect(voice.canCall.value).toBe(false);
    voice.startCall();
    expect(voice.calling.value).toBe(false);
  });

  it("stops when another chat opens, and is counted in the chat and with the bot it was made with", async () => {
    const { voice, chatId, botId, ended } = dictation();
    voice.startCall();
    expect(voice.calling.value).toBe(true);
    chatId.value = "6";
    botId.value = "8";
    await nextTick();
    expect(voice.calling.value).toBe(false);
    // The call bar ends the call as it closes.
    voice.callEnded(12);
    expect(ended).toEqual([{ chatId: "5", botId: "7", seconds: 12 }]);
  });
});
