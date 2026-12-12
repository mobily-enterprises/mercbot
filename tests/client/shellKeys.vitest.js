import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { useShellKeys } from "../../src/components/mercbot/useShellKeys.js";

// The shell's keyboard (useShellKeys.js): which shortcut runs what, with a palette or a dialog open, a held key, the ring
// Ctrl+Alt+Tab moves through the chats and leaving the window. There's no DOM: the window is a stand-in that keeps the
// listeners the shell adds, and each key is the event the browser would send.

/** A key the browser sends: `code` with the modifiers named, never typed with AltGr. */
const key = (code, modifiers = {}) => ({
  code, key: code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, repeat: false, target: { tagName: "BODY" },
  getModifierState: () => false, prevented: false, preventDefault() { this.prevented = true; }, ...modifiers
});
const CTRL = { ctrlKey: true };
const CTRL_ALT = { ctrlKey: true, altKey: true };

/** The shell's keys mounted with stand-ins that note what each key did; the sidebar's chats are 1, 2 and 3, 1 open. */
function shellKeys({ paletteOpen = false, overlayOpen = false } = {}) {
  const listeners = {};
  vi.stubGlobal("window", { addEventListener: (name, listener) => { listeners[name] = listener; }, removeEventListener: (name) => { delete listeners[name]; } });
  vi.stubGlobal("document", { querySelector: () => null });
  const done = [];
  const palette = ref(paletteOpen);
  const actions = new Proxy({}, { get: (_, name) => () => done.push(["action", name]) });
  let state = null;
  const mounted = bareMount({
    setup() {
      state = useShellKeys({
        actions, visualOrder: ref(["1", "2", "3"]), currentChatId: () => "1",
        selectChat: (id) => done.push(["selectChat", id]), selectIndex: (index) => done.push(["selectIndex", index]),
        paletteOpen: palette, overlayOpen: () => overlayOpen, detailsDismissable: () => false, closeDetails: () => done.push(["closeDetails"]),
        releaseDictation: () => done.push(["releaseDictation"])
      });
      return () => null;
    }
  });
  const press = (event) => { listeners.keydown(event); return event; };
  return { listeners, done, palette, state: () => state, press, release: (event) => listeners.keyup(event), unmount: mounted.unmount };
}

describe("the shell's keyboard", () => {
  it("runs a shortcut's action and keeps the browser's own use of the key", () => {
    const keys = shellKeys();
    const event = keys.press(key("KeyB", CTRL));
    expect([keys.done, event.prevented]).toEqual([[["action", "toggleCompact"]], true]);
  });

  it("closes the search palette with Ctrl+K when it is open, opening nothing", () => {
    const keys = shellKeys({ paletteOpen: true });
    const event = keys.press(key("KeyK", CTRL));
    expect([keys.palette.value, keys.done, event.prevented]).toEqual([false, [], true]);
  });

  it("leaves Ctrl+Shift+F to the palette's own search box while the palette is open", () => {
    const keys = shellKeys({ paletteOpen: true });
    keys.press(key("KeyF", { ctrlKey: true, shiftKey: true }));
    expect([keys.palette.value, keys.done]).toEqual([true, [["action", "search"]]]);
  });

  it("lets an open dialog keep every shortcut but Keyboard shortcuts", () => {
    const keys = shellKeys({ overlayOpen: true });
    const settings = keys.press(key("Comma", CTRL));
    const chat = keys.press(key("Digit2", CTRL_ALT));
    const sheet = keys.press(key("Slash", CTRL));
    expect([keys.done, settings.prevented, chat.prevented, sheet.prevented]).toEqual([[["action", "shortcuts"]], false, false, true]);
  });

  it("counts only the first press of a held Ctrl+D", () => {
    const keys = shellKeys();
    keys.press(key("KeyD", CTRL));
    keys.press(key("KeyD", { ...CTRL, repeat: true }));
    keys.press(key("KeyD", { ...CTRL, repeat: true }));
    expect(keys.done).toEqual([["action", "dictate"]]);
  });

  it("ends a held Ctrl+D's dictation when D is let go", () => {
    const keys = shellKeys();
    keys.press(key("KeyD", CTRL));
    keys.release(key("KeyD"));
    expect(keys.done).toEqual([["action", "dictate"], ["releaseDictation"]]);
  });

  it("opens a chat by its place in the sidebar with Ctrl+Alt and its number", () => {
    const keys = shellKeys();
    keys.press(key("Digit3", CTRL_ALT));
    expect(keys.done).toEqual([["selectIndex", 2]]);
  });

  it("moves the ring to the next chat with Ctrl+Alt+Tab and back with Shift, wrapping round", () => {
    const keys = shellKeys();
    const ringed = [];
    for (const shiftKey of [false, false, false, true]) {
      keys.press(key("Tab", { ...CTRL_ALT, shiftKey }));
      ringed.push(keys.state().switchHighlightId.value);
    }
    expect([ringed, keys.done]).toEqual([["2", "3", "1", "3"], []]);
  });

  it("opens the ringed chat when Ctrl+Alt is let go", () => {
    const keys = shellKeys();
    keys.press(key("Tab", CTRL_ALT));
    keys.press(key("Tab", CTRL_ALT));
    keys.release(key("ControlLeft", { altKey: true }));
    expect([keys.done, keys.state().switchHighlightId.value]).toEqual([[["selectChat", "3"]], ""]);
  });

  it("shows the chats' numbers while Ctrl+Alt is held", () => {
    const keys = shellKeys();
    keys.press(key("AltLeft", CTRL_ALT));
    expect(keys.state().positionHints.value).toBe(true);
  });

  it("hides the chats' numbers and forgets the ring when the window loses focus", () => {
    const keys = shellKeys();
    keys.press(key("Tab", CTRL_ALT));
    keys.listeners.blur();
    expect([keys.state().positionHints.value, keys.state().switchHighlightId.value, keys.done]).toEqual([false, "", []]);
  });

  it("stops listening to the window once the shell has gone", () => {
    const keys = shellKeys();
    keys.unmount();
    expect(Object.keys(keys.listeners)).toEqual([]);
  });
});
