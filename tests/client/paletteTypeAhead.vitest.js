import { nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The search palette loads with its first opening (Speed pass, workspaceFirstLoad.vitest.js), so a person who presses
// Ctrl+K and types at once types before it shows. What they type meanwhile is kept for it (typeAhead.js), never lost nor
// sent to whatever had the focus (a chat's message box, where Enter sends), and the palette opens with it, running its
// first result when Enter was typed too. The keyboard here is a stand-in for the window, whose events say where the
// focus was; the palette's routes are stand-ins too.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { search: async () => ({ routines: [], messages: [], files: [] }) } }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { installed: async () => ({ plugins: [] }) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { archived: async () => ({ chats: [], next: null }) } }));
const { useTypeAhead } = await import("../../src/components/mercbot/typeAhead.js");
const { default: MercbotSearchPalette } = await import("../../src/components/mercbot/MercbotSearchPalette.vue");

/** A keydown on the stand-in window, from where the focus is (`inPalette`), with the modifiers given. */
function press(keyboard, key, { inPalette = false, ctrlKey = false, altKey = false, metaKey = false } = {}) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), {
    key, ctrlKey, altKey, metaKey, inPalette, getModifierState: () => false
  });
  keyboard.dispatchEvent(event);
  return event.defaultPrevented;
}

/** The type-ahead mounted as the shell has it, over the stand-in window, with the palette's opening. */
function typeAhead() {
  const keyboard = new EventTarget();
  vi.stubGlobal("window", keyboard);
  const open = ref(false);
  let typed = null;
  const host = bareMount({
    setup() {
      typed = useTypeAhead({ open, inside: (event) => event.inPalette });
      return () => null;
    }
  });
  return { keyboard, open, typed, unmount: host.unmount };
}

describe("keys typed while the search palette loads", () => {
  it("are kept for it, Backspace taking the last one off, and Enter noted, none reaching where the focus was", async () => {
    const { keyboard, open, typed, unmount } = typeAhead();
    open.value = true;
    const kept = [..."Settings: Vaulx"].map((key) => press(keyboard, key));
    kept.push(press(keyboard, "Backspace"), press(keyboard, "t"), press(keyboard, "Enter"));
    expect(kept).toEqual(Array(18).fill(true));
    expect({ ...typed }).toEqual({ text: "Settings: Vault", enter: true });
    unmount();
  });

  it("are not kept once the focus is in the palette, nor with Ctrl, Alt or Meta, nor while it is closed", async () => {
    const { keyboard, open, typed, unmount } = typeAhead();
    expect(press(keyboard, "a")).toBe(false);
    open.value = true;
    expect([
      press(keyboard, "b", { inPalette: true }),
      press(keyboard, "Enter", { inPalette: true }),
      press(keyboard, "k", { ctrlKey: true }),
      press(keyboard, "w", { altKey: true }),
      press(keyboard, "c", { metaKey: true }),
      press(keyboard, "Escape")
    ]).toEqual([false, false, false, false, false, false]);
    expect({ ...typed }).toEqual({ text: "", enter: false });
    unmount();
  });

  it("start again from nothing at each opening, and stop with the shell", async () => {
    const { keyboard, open, typed, unmount } = typeAhead();
    open.value = true;
    press(keyboard, "x");
    press(keyboard, "Enter");
    open.value = false;
    open.value = true;
    expect({ ...typed }).toEqual({ text: "", enter: false });
    unmount();
    expect(press(keyboard, "y")).toBe(false);
    expect({ ...typed }).toEqual({ text: "", enter: false });
  });
});

describe("the search palette opened after keys were typed for it", () => {
  const settingsSections = [{ value: "general", title: "General" }, { value: "vault", title: "Vault" }];

  it("shows what was typed as its search", async () => {
    const palette = bareMount(MercbotSearchPalette, { chats: [], modelValue: true, settingsSections, typed: { text: "Settings: Vault", enter: false } });
    await nextTick();
    expect(palette.setup.query).toBe("Settings: Vault");
    expect(palette.setup.entries[0].key).toBe("settings:vault");
    palette.unmount();
  });

  it("runs its first result when Enter was typed too, and closes", async () => {
    const ran = [];
    const closed = [];
    const palette = bareMount(MercbotSearchPalette, {
      chats: [], modelValue: true, settingsSections, typed: { text: "Settings: Vault", enter: true },
      onRun: (entry) => ran.push(entry.key), "onUpdate:modelValue": (value) => closed.push(value)
    });
    await nextTick();
    expect(ran).toEqual(["settings:vault"]);
    expect(closed).toEqual([false]);
    palette.unmount();
  });

  it("opens empty when nothing was typed for it", async () => {
    const ran = [];
    const palette = bareMount(MercbotSearchPalette, { chats: [], modelValue: true, settingsSections, onRun: (entry) => ran.push(entry.key) });
    await nextTick();
    expect([palette.setup.query, ran]).toEqual(["", []]);
    palette.unmount();
  });
});
