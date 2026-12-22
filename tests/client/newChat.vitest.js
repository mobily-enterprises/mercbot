import { computed, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// New room (plan 4.3, D15): Public (the default) or Private, each with what it means and fixed once the room has
// started, and a Name it needs, with no To: line, no bots and no first message. Create makes the room with the person
// alone in it and opens it, then Invite, public or private; what the server says of the name shows under it. Continue
// with others (D-114) opens it from a direct chat: Public, the bot coming along, and its note put in the new room's
// composer unless the person wrote there, with no Invite (its bot is there already). The chat routes are a stand-in that notes each call and answers what the
// server would.
const log = vi.hoisted(() => []);
// The chat a create makes (or the error it answers), and the hand-over note.
// `gate`, when set, holds the create's answer until it settles, as a server still making the room.
const answers = vi.hoisted(() => ({ made: null, note: null, gate: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    create: async (choice) => {
      log.push(["create", choice]);
      if (answers.gate) await answers.gate;
      if (answers.made instanceof Error) throw answers.made;
      return { chat: answers.made };
    },
    handOverNote: async (chatId) => {
      log.push(["handOverNote", chatId]);
      if (answers.note instanceof Error) throw answers.note;
      return { note: answers.note };
    }
  }
}));
// The dialog renders its content in place, as it does once it's open in a browser (on the server Vuetify's overlays
// render nothing).
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));

const { default: MercbotNewChat } = await import("../../src/components/mercbot/MercbotNewChat.vue");
const { useNewChat } = await import("../../src/components/mercbot/useNewChat.js");

/** New room's HTML, rendered with the app's Vuetify, its apostrophes as written, without scoped styles' marks. */
const newRoom = async (props) => (await rendered(MercbotNewChat, { bots: BOTS, homeName: "Rossi family", ...props })).html;
/** Each button, in order: its words, its aria-label and whether it's disabled. */
const buttons = (html) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/gu)].map(([, attributes, inside]) => ({
  text: textOf(inside),
  label: /aria-label="([^"]*)"/u.exec(attributes)?.[1] ?? null,
  disabled: /\sdisabled(?=[\s>=]|$)/u.test(attributes)
}));
/** The kind radio's <input> for `value`, and whether it's checked. */
const checked = (html, value) => /\schecked(?=[\s>=]|$)/u.test(new RegExp(`<input[^>]*value="${value}"[^>]*>`, "u").exec(html)?.[0] ?? "");

const bot = (id, name) => ({ id, name, color: "#E65100", shape: "cloud", isMain: false, isBuilder: false, archivedAt: null });
const BOTS = [bot("7", "Chef"), bot("8", "Shopper")];
const choice = (extra = {}) => ({ kind: "public", name: "", problem: "", ...extra });
const MADE = { id: "55", kind: "public", title: "Kitchen reno", people: [], bots: [] };
// The person's direct chat with Chef, open as New room starts.
const DIRECT = { id: "31", kind: "private", directBotId: "7", people: [{ userId: "1", name: "Anna Rossi" }], bots: [] };

/** New room's flow, with the open chat following showChat and each chat's draft kept (from `drafted`), as the shell has them. */
function newChatFlow(drafted = {}) {
  const open = ref(DIRECT);
  const drafts = ref(drafted);
  const currentDraft = computed({
    get: () => drafts.value[open.value?.id] || "",
    set: (value) => { drafts.value = { ...drafts.value, [open.value.id]: value }; }
  });
  const flow = useNewChat({
    currentChat: computed(() => open.value),
    currentDraft,
    store: { addChat: (chat) => log.push(["addChat", chat.id]) },
    showChat: async (chatId) => {
      log.push(["showChat", chatId]);
      open.value = { ...MADE, id: chatId };
    },
    onMade: (chat) => log.push(["invite", chat.id]),
    reportFailure: (words, cause) => log.push(["reportFailure", words, cause])
  });
  return { ...flow, drafts, currentDraft };
}

beforeEach(() => {
  log.length = 0;
  answers.made = MADE;
  answers.note = null;
});

describe("New room", () => {
  it("offers Public, chosen, then Private, each with what it means, fixed once the room has started", async () => {
    const html = await newRoom({ choice: choice() });
    expect(textOf(html)).toContain("New room");
    expect([...html.matchAll(/mb-new-chat__kind-name">([^<]*)<\/span><span class="mb-new-chat__kind-line">([^<]*)</gu)]
      .map(([, name, means]) => [name, means])).toEqual([
      ["Public", "Everyone in Rossi family can open it, and its bots remember what's said here in their other chats."],
      ["Private", "Only its members can open it, and its bots bring it up only in chats where everyone is also in this room."]
    ]);
    expect(checked(html, "public")).toBe(true);
    expect(checked(html, "private")).toBe(false);
    expect(textOf(html)).toContain("You can't change this once the room has started.");
  });

  it("asks for a Name and nothing else: no To: line, no bots, no public chats to join, no first message", async () => {
    const html = await newRoom({ choice: choice() });
    // Vuetify's field, named by its own label (docs/ui-style.md, section 6).
    expect(html).toMatch(/<label class="v-label v-field-label[^"]*"[^>]*for="mb-new-chat-name">(?:<!--[^>]*-->)*Name(?:<!--[^>]*-->)*<\/label>/u);
    expect(/aria-required="true"/u.test(/<input[^>]*id="mb-new-chat-name"[^>]*>/u.exec(html)?.[0] ?? "")).toBe(true);
    for (const gone of ["To:", "Title (optional)", "Or join a public chat", "First message", "Start"]) expect(textOf(html)).not.toContain(gone);
    expect(buttons(html).map((entry) => entry.text).filter(Boolean)).toEqual(["Cancel", "Create room"]);
  });

  it("shows what the server said of the name under it, and Creating… while it's made", async () => {
    const refused = await newRoom({ choice: choice({ name: " ", problem: "Give the room a name." }) });
    // Under the field as its own error, which it's described by (Vuetify's field, docs/ui-style.md, section 6).
    const field = /<input[^>]*id="mb-new-chat-name"[^>]*>/u.exec(refused)?.[0] ?? "";
    expect(/aria-invalid="true"/u.test(field)).toBe(true);
    const described = /aria-describedby="([^"]+)"/u.exec(field)?.[1];
    expect(textOf(new RegExp(`<div[^>]*id="${described}"[^>]*>[\\s\\S]*?</div>`, "u").exec(refused)?.[0] ?? "")).toBe("Give the room a name.");
    const making = buttons(await newRoom({ choice: choice({ name: "Kitchen reno" }), starting: true }));
    // Pending while it's made (v-pending, a browser's directive: aria-disabled there), never disabled, so focus stays on it.
    expect(making.find((entry) => entry.text === "Creating…")?.disabled).toBe(false);
    expect(making.find((entry) => entry.text === "Cancel")?.disabled).toBe(true);
  });

  // Amazing mode draws the choice as two doors in place of the radios (plan item 13, newRoomDoors.vitest.js).
  it("in amazing mode, offers the choice as two doors, not the radios, with the name and the same actions", async () => {
    const html = await newRoom({ choice: choice(), amazing: true });
    expect([html.includes('role="radiogroup"'), html.includes('name="mb-new-chat-kind"'), textOf(html).includes("You can't change the door once the room has started.")])
      .toEqual([true, false, true]);
    expect(/<input[^>]*id="mb-new-chat-name"[^>]*>/u.test(html)).toBe(true);
    expect(buttons(html).map((entry) => entry.text).filter(Boolean)).toEqual(["Open Anyone in Rossi family can come in", "Private Only who you invite", "Cancel", "Create room"]);
    expect(html.indexOf('id="mb-new-chat-name"')).toBeLessThan(html.indexOf('role="radiogroup"'));
  });

  it("says, carrying a direct chat on, that its bot comes along with its note", async () => {
    const html = await newRoom({ choice: choice({ continuing: { chatId: "31", botId: "7" } }) });
    expect(textOf(html)).toContain("Chef comes along, and its note for the others is ready to send.");
    expect(checked(html, "public")).toBe(true);
  });
});

describe("making a room", () => {
  it("opens as a public room with no name yet", () => {
    const flow = newChatFlow();
    flow.openNewChat();
    expect(flow.newChat.value).toEqual({ kind: "public", name: "", problem: "" });
  });

  it("won't make a room without a name, and says so under the field", async () => {
    const flow = newChatFlow();
    flow.openNewChat();
    flow.changeNewChat({ name: "   " });
    await flow.startNewChat();
    expect(log).toEqual([]);
    expect(flow.newChat.value.problem).toBe("Give the room a name.");
    flow.changeNewChat({ name: "K" });
    expect(flow.newChat.value.problem, "typing clears it").toBe("");
  });

  it("makes a public room with the person alone in it, once, opens it, then opens Invite", async () => {
    const flow = newChatFlow();
    flow.openNewChat();
    flow.changeNewChat({ name: "  Kitchen reno " });
    await Promise.all([flow.startNewChat(), flow.startNewChat()]);
    expect(log).toEqual([
      ["create", { kind: "public", title: "Kitchen reno", people: [], bots: [] }],
      ["addChat", "55"],
      ["showChat", "55"],
      ["invite", "55"]
    ]);
    expect(flow.newChat.value).toBeNull();
  });

  it("opens Invite right after a private room is made", async () => {
    answers.made = { ...MADE, id: "56", kind: "private" };
    const flow = newChatFlow();
    flow.openNewChat();
    flow.changeNewChat({ kind: "private", name: "Plans" });
    await flow.startNewChat();
    expect(log).toEqual([
      ["create", { kind: "private", title: "Plans", people: [], bots: [] }],
      ["addChat", "56"],
      ["showChat", "56"],
      ["invite", "56"]
    ]);
  });

  it("keeps New room open with the server's words under the name when it refuses the name", async () => {
    answers.made = Object.assign(new Error("Give the room a name."), { status: 400, code: "bots_chat_needs_title" });
    const flow = newChatFlow();
    flow.openNewChat();
    flow.changeNewChat({ name: "x" });
    await flow.startNewChat();
    expect(flow.newChat.value).toEqual({ kind: "public", name: "x", problem: "Give the room a name." });
    expect(log.filter(([what]) => what === "reportFailure")).toEqual([]);
  });

  it("never shows the transport's words under the name: a bare refusal says the room didn't start", async () => {
    answers.made = Object.assign(new Error("Request failed with status 400."), { status: 400 });
    const flow = newChatFlow();
    flow.openNewChat();
    flow.changeNewChat({ name: "x" });
    await flow.startNewChat();
    expect([flow.newChat.value.problem, log.filter(([what]) => what === "reportFailure").map(([, words]) => words)])
      .toEqual(["", ["The room didn't start. Something went wrong on Mercbot's side. Try again."]]);
  });

  it("says the server's own sentence when it refuses the room for another reason, and Mercbot's when it failed on the way", async () => {
    answers.made = Object.assign(new Error("This home has as many rooms as it can hold. Archive one to start another."), { status: 409, code: "bots_room_limit" });
    const flow = newChatFlow();
    flow.openNewChat();
    flow.changeNewChat({ name: "Kitchen" });
    await flow.startNewChat();
    answers.made = Object.assign(new Error("Failed to fetch"), { status: 0 });
    await flow.startNewChat();
    expect(log.filter(([what]) => what === "reportFailure").map(([, words]) => words)).toEqual([
      "This home has as many rooms as it can hold. Archive one to start another.",
      "The room didn't start. Couldn't reach Mercbot. Check your connection and try again."
    ]);
  });

  it("keeps the name typed while the room was being made when the server refuses the name", async () => {
    answers.made = Object.assign(new Error("That name is taken."), { status: 400 });
    let answer;
    answers.gate = new Promise((resolve) => (answer = resolve));
    try {
      const flow = newChatFlow();
      flow.openNewChat();
      flow.changeNewChat({ name: "Kitchen" });
      const made = flow.startNewChat();
      flow.changeNewChat({ name: "Kitchen reno" });
      answer();
      await made;
      expect(flow.newChat.value).toEqual({ kind: "public", name: "Kitchen reno", problem: "That name is taken." });
    } finally {
      answers.gate = null;
    }
  });
});

describe("Continue with others", () => {
  /** New room's flow from the direct chat, with the person's own draft there, and the bot's note `note` (or its failure). */
  function flowWith(note) {
    answers.note = note;
    return newChatFlow({ 31: "my own draft in the direct chat" });
  }

  it("opens New room, Public, with the direct chat's bot coming along, and asks the bot for its note", async () => {
    const flow = flowWith("Continuing from my chat with Chef: dinner for six.");
    flow.continueWithOthers(DIRECT);
    expect(flow.newChat.value).toEqual({ kind: "public", name: "", problem: "", continuing: { chatId: "31", botId: "7" } });
    expect(log).toEqual([["handOverNote", "31"]]);
  });

  it("makes the room with the bot, opens it and puts the note in its composer, with no Invite; the direct chat isn't changed", async () => {
    const flow = flowWith("Continuing from my chat with Chef: dinner for six.");
    flow.continueWithOthers(DIRECT);
    flow.changeNewChat({ name: "Dinner" });
    await flow.startNewChat();
    expect(log).toEqual([
      ["handOverNote", "31"],
      ["create", { kind: "public", title: "Dinner", people: [], bots: ["7"] }],
      ["addChat", "55"],
      ["showChat", "55"]
    ]);
    expect(flow.drafts.value).toEqual({ 31: "my own draft in the direct chat", 55: "Continuing from my chat with Chef: dinner for six." });
  });

  it("leaves what the person wrote in the new room in place of the note", async () => {
    const flow = flowWith("A note");
    flow.continueWithOthers(DIRECT);
    flow.changeNewChat({ name: "Dinner" });
    flow.drafts.value = { ...flow.drafts.value, 55: "I'll write it myself" };
    await flow.startNewChat();
    expect(flow.drafts.value[55]).toBe("I'll write it myself");
  });

  it("says the server's words when it refuses the note, putting nothing in the new room's composer", async () => {
    const refusal = Object.assign(new Error("Chef is archived. Unarchive it to continue."), { status: 409 });
    const failed = flowWith(refusal);
    failed.continueWithOthers(DIRECT);
    failed.changeNewChat({ name: "Dinner" });
    await failed.startNewChat();
    const said = log.filter(([what]) => what === "reportFailure");
    expect([said, failed.drafts.value[55]]).toEqual([[["reportFailure", "Chef is archived. Unarchive it to continue.", refusal]], undefined]);
    expect(said[0][2]).toBe(refusal);
  });

  it("says the note didn't come when the connection fails, putting nothing in the new room's composer", async () => {
    const offline = flowWith(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    offline.continueWithOthers(DIRECT);
    offline.changeNewChat({ name: "Dinner" });
    await offline.startNewChat();
    const said = log.filter(([what]) => what === "reportFailure").map(([, words]) => words);
    expect([said, offline.drafts.value[55]]).toEqual([["The note didn't come. Write the first message yourself. Couldn't reach Mercbot. Check your connection and try again."], undefined]);
  });
});
