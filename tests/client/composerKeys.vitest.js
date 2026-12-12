import { effectScope, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

// The message box's own keys (useComposerKeys.js), with its real mentions and skills (useComposerTokens.js): Backspace
// or Delete takes a mention or a skill as a whole; Enter sends, but not while a word is still being composed (an IME)
// nor with Shift; Escape first leaves the reply being written, then the box; Backspace at the very start takes the last
// quote off; and in an open @ menu the arrows move its highlight, Enter or Tab puts the highlighted one in, and Escape
// closes it, leaving the box and the reply alone. There's no DOM: the box is a stand-in textarea with its caret, and the
// skills and apps routes are stand-ins.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { skills: async () => ({ skills: [] }) } }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { installed: async () => ({ plugins: [] }) } }));
const { useComposerTokens } = await import("../../src/components/mercbot/useComposerTokens.js");
const { useComposerKeys } = await import("../../src/components/mercbot/useComposerKeys.js");

const ANA = { id: "7", name: "Ana", color: "#1E86FC", shape: "cloud", archivedAt: null };
const BEA = { id: "3", name: "Bea" };

let scope = null;
afterEach(() => scope?.stop());

/** The message box of a chat with Ana (a bot) and Bea (a person), its draft `text` with the caret at its end. */
function composer({ text = "", quotes = [], reply = null, bots = [ANA], people = [BEA] } = {}) {
  const field = {
    selectionStart: text.length,
    selectionEnd: text.length,
    blurred: 0,
    setSelectionRange(start, end) { Object.assign(this, { selectionStart: start, selectionEnd: end }); },
    focus() {},
    blur() { this.blurred += 1; }
  };
  const draft = ref(text);
  const input = ref(field);
  const sent = [];
  const state = { quotes: ref(quotes), replyTarget: ref(reply) };
  scope = effectScope();
  const parts = scope.run(() => {
    const tokens = useComposerTokens({ draft, input, several: ref(bots.length + people.length > 1), mentionBots: ref(bots), mentionPeople: ref(people), chatId: ref("9") });
    const keys = useComposerKeys({ draft, input, quotes: state.quotes, replyTarget: state.replyTarget, tokens, send: () => sent.push(draft.value) });
    return { tokens, keys };
  });
  /** A key pressed in the box: whether the page kept it from the browser, and from the page's other listeners. */
  const press = (key, extra = {}) => {
    const event = { key, target: field, shiftKey: false, isComposing: false, prevented: false, stopped: false, ...extra };
    event.preventDefault = () => { event.prevented = true; };
    event.stopPropagation = () => { event.stopped = true; };
    parts.keys.onComposerKeydown(event);
    return { prevented: event.prevented, stopped: event.stopped };
  };
  /** Typed `typed` at the caret, as the box's input event tells the tokens. */
  const type = (typed) => {
    draft.value += typed;
    field.setSelectionRange(draft.value.length, draft.value.length);
    parts.tokens.updateMention();
  };
  return { field, draft, sent, press, type, ...state, tokens: parts.tokens };
}

/** "Hi @Ana " written by choosing Ana in the @ menu. */
async function withMention() {
  const box = composer({ text: "Hi " });
  box.type("@");
  box.tokens.insertMention(box.tokens.mentionRows.value.find((row) => row.label === "Ana"));
  await nextTick();
  return box;
}

describe("a mention in the message box", () => {
  it("goes as a whole with Backspace just after it", async () => {
    const box = await withMention();
    box.field.setSelectionRange(7, 7);
    const pressed = box.press("Backspace");
    await nextTick();
    expect([box.draft.value, pressed.prevented, box.field.selectionStart]).toEqual(["Hi  ", true, 3]);
  });

  it("goes as a whole with Delete just before it", async () => {
    const box = await withMention();
    box.field.setSelectionRange(3, 3);
    const pressed = box.press("Delete");
    await nextTick();
    expect([box.draft.value, pressed.prevented, box.field.selectionStart]).toEqual(["Hi  ", true, 3]);
  });

  it("leaves Backspace past it to the browser", async () => {
    const box = await withMention();
    const pressed = box.press("Backspace");
    expect([box.draft.value, pressed.prevented]).toEqual(["Hi @Ana ", false]);
  });
});

describe("a skill in the message box", () => {
  it("goes as a whole with Backspace just after it", async () => {
    const box = composer({ people: [] });
    box.type("/");
    box.tokens.insertSkill({ id: "s1", name: "Weekly rota" });
    await nextTick();
    box.field.setSelectionRange(12, 12);
    const pressed = box.press("Backspace");
    await nextTick();
    expect([box.draft.value, pressed.prevented]).toEqual([" ", true]);
  });
});

describe("Enter in the message box", () => {
  it("sends", () => {
    const box = composer({ text: "Dinner at seven" });
    expect([box.press("Enter").prevented, box.sent]).toEqual([true, ["Dinner at seven"]]);
  });

  it("doesn't send while a word is still being composed", () => {
    const box = composer({ text: "ばんごはん" });
    expect([box.press("Enter", { isComposing: true }).prevented, box.sent]).toEqual([false, []]);
  });

  it("with Shift starts a line instead of sending", () => {
    const box = composer({ text: "Dinner" });
    expect([box.press("Enter", { shiftKey: true }).prevented, box.sent]).toEqual([false, []]);
  });
});

describe("Escape in the message box", () => {
  it("first leaves the reply being written, keeping the box", () => {
    const box = composer({ reply: { id: "41", text: "Who's cooking?" } });
    box.press("Escape");
    expect([box.replyTarget.value, box.field.blurred]).toEqual([null, 0]);
  });

  it("with no reply being written, leaves the box", () => {
    const box = composer({ reply: { id: "41", text: "Who's cooking?" } });
    box.press("Escape");
    box.press("Escape");
    expect(box.field.blurred).toBe(1);
  });
});

describe("Backspace at the very start of the message box", () => {
  it("takes the last quote off", () => {
    const box = composer({ text: "Agreed", quotes: ["Dinner at seven", "Bring wine"] });
    box.field.setSelectionRange(0, 0);
    box.press("Backspace");
    expect([box.quotes.value, box.draft.value]).toEqual([["Dinner at seven"], "Agreed"]);
  });

  it("with the text selected from the start, leaves the quotes", () => {
    const box = composer({ text: "Agreed", quotes: ["Dinner at seven"] });
    box.field.setSelectionRange(0, 6);
    box.press("Backspace");
    expect(box.quotes.value).toEqual(["Dinner at seven"]);
  });
});

describe("the @ menu open in the message box", () => {
  /** The @ menu open on everyone, Bea and Ana. */
  function menuOpen() {
    const box = composer();
    box.type("@");
    return box;
  }

  it("lists everyone, then the chat's people, then its bots", () => {
    expect(menuOpen().tokens.mentionRows.value.map((row) => row.label)).toEqual(["everyone", "Bea", "Ana"]);
  });

  it("moves its highlight down and up with the arrows, round from either end", () => {
    const box = menuOpen();
    const active = [];
    for (const key of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp"]) {
      box.press(key);
      active.push(box.tokens.mention.value.active);
    }
    expect(active).toEqual([1, 2, 0, 2]);
  });

  it("puts the highlighted one in with Enter, sending nothing", async () => {
    const box = menuOpen();
    box.press("ArrowDown");
    const pressed = box.press("Enter");
    await nextTick();
    expect([box.draft.value, pressed.prevented, box.sent, box.tokens.mention.value]).toEqual(["@Bea ", true, [], null]);
  });

  it("puts the highlighted one in with Tab", async () => {
    const box = menuOpen();
    box.press("ArrowUp");
    box.press("Tab");
    await nextTick();
    expect(box.draft.value).toBe("@Ana ");
  });

  it("closes with Escape, keeping the reply and the box", () => {
    const box = composer({ reply: { id: "41", text: "Who's cooking?" } });
    box.type("@");
    const pressed = box.press("Escape");
    expect([box.tokens.mention.value, pressed, box.replyTarget.value?.id, box.field.blurred]).toEqual([null, { prevented: true, stopped: true }, "41", 0]);
  });
});
