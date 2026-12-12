import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { useSelectionPill } from "../../src/components/mercbot/useSelectionPill.js";

// Add selection to chat (useSelectionPill.js): text selected in the chat's column gets a pill above it, and adding it
// quotes the text in the composer. There's no DOM: the page's selection, the column and the chat's panel are stand-ins
// with the rectangles the browser would measure.

const IN_CHAT = { name: "a message's words" };
const ELSEWHERE = { name: "the sidebar's words" };
// The chat's panel, 200px from the window's left and 100px from its top.
const PANEL = { top: 100, left: 200 };

/** The page with `text` selected at `anchorNode`, its first line's rectangle `rect`; `cleared` notes removeAllRanges. */
function selecting(text, { anchorNode = IN_CHAT, rect = { top: 300, left: 260 } } = {}) {
  const page = { cleared: 0, listeners: {} };
  const selection = {
    toString: () => text,
    rangeCount: text ? 1 : 0,
    anchorNode,
    getRangeAt: () => ({ getClientRects: () => [rect] }),
    removeAllRanges: () => { page.cleared += 1; }
  };
  vi.stubGlobal("window", { getSelection: () => selection });
  vi.stubGlobal("document", {
    addEventListener: (name, listener) => { page.listeners[name] = listener; },
    removeEventListener: (name) => { delete page.listeners[name]; }
  });
  return page;
}

/** The pill mounted on a chat whose column holds IN_CHAT only, with the quotes and composer focus it changes. */
function pill() {
  const column = ref({ contains: (node) => node === IN_CHAT });
  const scroller = ref({ parentElement: { getBoundingClientRect: () => PANEL } });
  const quotes = ref(["an earlier quote"]);
  const focused = [];
  let state = null;
  const mounted = bareMount({
    setup() {
      state = useSelectionPill({ column, scroller, quotes, focusComposer: () => focused.push("composer") });
      return () => null;
    }
  });
  return { ...state, quotes, focused, unmount: mounted.unmount };
}

describe("the pill above text selected in the chat", () => {
  it("sits 34px above the selection, measured from the chat's panel", () => {
    const page = selecting("Tomorrow at nine");
    const chat = pill();
    page.listeners.selectionchange();
    expect(chat.selectionPill.value).toEqual({ top: 166, left: 60 });
  });

  it("stays at least 8px in from the panel's left edge", () => {
    const page = selecting("Tomorrow at nine", { rect: { top: 300, left: 203 } });
    const chat = pill();
    page.listeners.selectionchange();
    expect(chat.selectionPill.value).toEqual({ top: 166, left: 8 });
  });

  it("isn't shown for text selected outside the chat's column", () => {
    const page = selecting("Chef", { anchorNode: ELSEWHERE });
    const chat = pill();
    page.listeners.selectionchange();
    expect(chat.selectionPill.value).toBe(null);
  });

  it("isn't shown for a selection of only spaces", () => {
    const page = selecting("   ");
    const chat = pill();
    page.listeners.selectionchange();
    expect(chat.selectionPill.value).toBe(null);
  });

  it("goes when the selection is gone", () => {
    const page = selecting("Tomorrow at nine");
    const chat = pill();
    page.listeners.selectionchange();
    selecting("");
    page.listeners.selectionchange();
    expect(chat.selectionPill.value).toBe(null);
  });

  it("stops following the selection once the chat has gone", () => {
    const page = selecting("Tomorrow at nine");
    pill().unmount();
    expect(page.listeners).toEqual({});
  });
});

describe("adding the selection to the message", () => {
  it("moves the selected words into the composer as a quote after those already there", () => {
    const page = selecting("  Tomorrow at nine  ");
    const chat = pill();
    page.listeners.selectionchange();
    chat.addSelection();
    expect([chat.quotes.value, page.cleared, chat.selectionPill.value, chat.focused]).toEqual([["an earlier quote", "Tomorrow at nine"], 1, null, ["composer"]]);
  });

  it("quotes at most the first 4000 characters of the selection", () => {
    selecting(`${"a".repeat(3999)}bc`);
    const chat = pill();
    chat.addSelection();
    expect(chat.quotes.value[1]).toBe(`${"a".repeat(3999)}b`);
  });

  it("quotes nothing selected outside the chat's column, and leaves the composer alone", () => {
    const page = selecting("Chef", { anchorNode: ELSEWHERE });
    const chat = pill();
    chat.addSelection();
    expect([chat.quotes.value, page.cleared, chat.focused]).toEqual([["an earlier quote"], 0, []]);
  });
});
