import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { useShellKeys } from "../../src/components/mercbot/useShellKeys.js";
import { computeShellGeometry } from "../../src/components/mercbot/shellGeometry.js";
import { resolveAccent } from "../../src/components/mercbot/accent.js";
import { BOT_COLOURS } from "../../src/theme/palettes.js";
import { isUpKey, matchShortcut } from "../../src/components/mercbot/shortcuts.js";
import { uploadedPicture } from "../../src/components/mercbot/shellInitials.js";

const defaults = { compact: false, sidebarWidth: 280, detailsOpen: false, detailsWidth: 320 };

describe("shell geometry", () => {
  it("uses the default sidebar and a capped, centred column", () => {
    const at1040 = computeShellGeometry({ ...defaults, viewportWidth: 1040 });
    expect(at1040).toMatchObject({ compact: false, sidebarWidth: 280, chatWidth: 760, columnWidth: 728 });
    const at1440 = computeShellGeometry({ ...defaults, viewportWidth: 1440 });
    expect(at1440).toMatchObject({ sidebarWidth: 280, columnWidth: 960 });
  });

  it("forces the rail below 704 and honours the choice from 704", () => {
    expect(computeShellGeometry({ ...defaults, viewportWidth: 702 }).compact).toBe(true);
    expect(computeShellGeometry({ ...defaults, viewportWidth: 703 }).compact).toBe(true);
    expect(computeShellGeometry({ ...defaults, viewportWidth: 704 }).compact).toBe(false);
    expect(computeShellGeometry({ ...defaults, compact: true, viewportWidth: 1040 }).sidebarWidth).toBe(88);
  });

  it("keeps the rail layout from 600, and below it fills a phone with the chat", () => {
    expect(computeShellGeometry({ ...defaults, viewportWidth: 600 })).toMatchObject({ phone: false, chatWidth: 512, columnWidth: 480 });
    expect(computeShellGeometry({ ...defaults, detailsOpen: true, viewportWidth: 390 }))
      .toMatchObject({ phone: true, chatWidth: 390, columnWidth: 366, sidebarWidth: 342, detailsVisible: false });
  });

  it("clamps the sidebar width to 240–400", () => {
    expect(computeShellGeometry({ ...defaults, sidebarWidth: 100, viewportWidth: 1040 }).sidebarWidth).toBe(240);
    expect(computeShellGeometry({ ...defaults, sidebarWidth: 900, viewportWidth: 1440 }).sidebarWidth).toBe(400);
  });

  it("shrinks Details toward 280, then hides it while the chat keeps 424", () => {
    const open = { ...defaults, detailsOpen: true };
    expect(computeShellGeometry({ ...open, viewportWidth: 1100 })).toMatchObject({ detailsVisible: true, detailsWidth: 320 });
    expect(computeShellGeometry({ ...open, viewportWidth: 1000 })).toMatchObject({ detailsVisible: true, detailsWidth: 296, chatWidth: 424 });
    expect(computeShellGeometry({ ...open, viewportWidth: 984 })).toMatchObject({ detailsVisible: true, detailsWidth: 280 });
    expect(computeShellGeometry({ ...open, viewportWidth: 983 }).detailsVisible).toBe(false);
  });
});
// Apps kept open beside the chats (D-185): the panel sits between the chat and the details, the chat keeping its least
// width; where it can't, the panel floats over the chat.
describe("the open apps' panel beside the chats", () => {
  const base = { compact: false, sidebarWidth: 280, detailsOpen: false, detailsWidth: 320 };
  it("takes its width beside the chat, never squeezing the chat past its least width", () => {
    expect(computeShellGeometry({ ...base, viewportWidth: 1440, dockOpen: true, dockWidth: 440 })).toMatchObject({ dockVisible: true, dockWidth: 440, chatWidth: 720 });
    expect(computeShellGeometry({ ...base, viewportWidth: 1200, dockOpen: true, dockWidth: 700 })).toMatchObject({ dockVisible: true, dockWidth: 496, chatWidth: 424 });
    expect(computeShellGeometry({ ...base, viewportWidth: 1440, dockOpen: true, dockWidth: 9999 })).toMatchObject({ dockWidth: 736 }, "the chat keeps its least width before the panel its widest");
  });
  it("floats over the chat where both can't fit, and takes nothing when closed or on a phone", () => {
    expect(computeShellGeometry({ ...base, viewportWidth: 1000, dockOpen: true, dockWidth: 440 })).toMatchObject({ dockVisible: false, dockWidth: 0, chatWidth: 720 });
    expect(computeShellGeometry({ ...base, viewportWidth: 1440, dockOpen: false, dockWidth: 440 })).toMatchObject({ dockVisible: false, dockWidth: 0 });
    expect(computeShellGeometry({ ...base, viewportWidth: 400, dockOpen: true, dockWidth: 440 })).toMatchObject({ phone: true, dockVisible: false, dockWidth: 0 });
  });
  it("leaves the details their place beside it", () => {
    expect(computeShellGeometry({ ...base, viewportWidth: 1600, detailsOpen: true, dockOpen: true, dockWidth: 440 })).toMatchObject({ detailsWidth: 320, dockWidth: 440, chatWidth: 560 });
  });
});


describe("accent", () => {
  // The inverse surfaces of Mercbot's light and dark schemes.
  const light = { "inverse-surface": "#2e3036", "inverse-on-surface": "#f0f0f7" };
  const dark = { "inverse-surface": "#e2e2e9", "inverse-on-surface": "#2e3036" };

  it("inverts black to near-white in dark", () => {
    expect(resolveAccent({ botColor: "#1C1C1C", accentSetting: "bot", colors: light })).toEqual({ primary: "#2e3036", onPrimary: "#f0f0f7" });
    expect(resolveAccent({ botColor: "#000000", accentSetting: "bot", colors: dark })).toEqual({ primary: "#e2e2e9", onPrimary: "#2e3036" });
  });

  // WCAG 2's contrast of two #rrggbb colours, worked out here rather than taken from the code it checks.
  const contrastOf = (a, b) => {
    const luminance = (hex) => {
      const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
        .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (lighter + 0.05) / (darker + 0.05);
  };
  // The surfaces of Mercbot's schemes that text in the accent lies on: the nearest to it, surface-container-highest,
  // and the farthest, surface.
  const surfaces = {
    light: { "surface-container-highest": "#e2e2e9", surface: "#f9f9ff" },
    dark: { "surface-container-highest": "#33353a", surface: "#111318" }
  };

  it("reads 4.5:1 as text on its scheme's surfaces, with its label on it, for every colour a bot can have", () => {
    const colours = [...Object.values(BOT_COLOURS).filter((colour) => colour !== BOT_COLOURS.Black), "#00897B", "#7E57C2"];
    const found = [];
    for (const colour of colours) {
      for (const scheme of ["light", "dark"]) {
        const colors = { ...(scheme === "dark" ? dark : light), ...surfaces[scheme] };
        const { primary, onPrimary } = resolveAccent({ botColor: colour, accentSetting: "bot", colors, dark: scheme === "dark" });
        for (const [role, surface] of Object.entries(surfaces[scheme])) {
          const ratio = contrastOf(primary, surface);
          if (ratio < 4.5) found.push(`${colour} in ${scheme}: ${primary} on ${role} ${surface}, ${ratio.toFixed(2)}:1`);
        }
        const label = contrastOf(onPrimary, primary);
        if (label < 4.5) found.push(`${colour} in ${scheme}: its label ${onPrimary} on ${primary}, ${label.toFixed(2)}:1`);
      }
    }
    expect(found).toEqual([]);
  });

  it("keeps a bot's colour where it already reads, and its hue where it is darkened or lightened", () => {
    const inDark = { ...dark, ...surfaces.dark };
    expect(resolveAccent({ botColor: BOT_COLOURS.Amber, accentSetting: "bot", colors: inDark, dark: true }).primary).toBe(BOT_COLOURS.Amber);
    expect(resolveAccent({ botColor: BOT_COLOURS.Blue, accentSetting: "bot", colors: { ...light, ...surfaces.light }, dark: false })).toEqual({ primary: "#155EB0", onPrimary: "#FFFFFF" });
    expect(resolveAccent({ botColor: BOT_COLOURS.Blue, accentSetting: "bot", colors: inDark, dark: true })).toEqual({ primary: "#56A4FD", onPrimary: "#0C3665" });
  });

  it("follows the bot colour unless Black is chosen", () => {
    expect(resolveAccent({ botColor: "#E5484D", accentSetting: "bot", colors: { ...light, ...surfaces.light }, dark: false })).toEqual({ primary: "#AC363A", onPrimary: "#FFFFFF" });
    expect(resolveAccent({ botColor: "#E5484D", accentSetting: "black", colors: dark }).primary).toBe("#e2e2e9");
  });
});

describe("shortcuts (D-2)", () => {
  const key = (code, modifiers = {}) => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, getModifierState: () => false, ...modifiers });

  it("maps spec keys and our replacements", () => {
    expect(matchShortcut(key("KeyK", { ctrlKey: true }))).toEqual({ action: "search" });
    expect(matchShortcut(key("KeyF", { ctrlKey: true, shiftKey: true }))).toEqual({ action: "search" });
    expect(matchShortcut(key("KeyF", { ctrlKey: true }))).toEqual({ action: "find" });
    expect(matchShortcut(key("KeyN", { ctrlKey: true, altKey: true }))).toEqual({ action: "newBot" });
    expect(matchShortcut(key("KeyW", { ctrlKey: true, altKey: true }))).toEqual({ action: "skills" });
    expect(matchShortcut(key("KeyB", { ctrlKey: true }))).toEqual({ action: "toggleCompact" });
    expect(matchShortcut(key("KeyB", { ctrlKey: true, altKey: true }))).toEqual({ action: "toggleDetails" });
    expect(matchShortcut(key("Digit3", { ctrlKey: true, altKey: true }))).toEqual({ action: "goToChat", index: 2 });
    expect(matchShortcut(key("ArrowDown", { altKey: true }))).toEqual({ action: "nextChat" });
    expect(matchShortcut(key("Slash", { ctrlKey: true }))).toEqual({ action: "shortcuts" });
  });

  it("leaves browser-reserved and unmodified keys alone", () => {
    expect(matchShortcut(key("KeyN", { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key("Digit1", { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key("KeyK"))).toBeNull();
  });

  it("keeps Ctrl+[ for the shell's Up and binds no back or forward (D-64)", () => {
    expect(isUpKey(key("BracketLeft", { ctrlKey: true }))).toBe(true);
    expect(isUpKey(key("BracketLeft", { metaKey: true }))).toBe(true);
    expect(isUpKey(key("BracketLeft", { ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isUpKey(key("BracketRight", { ctrlKey: true }))).toBe(false);
    expect(matchShortcut(key("BracketLeft", { ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key("BracketRight", { ctrlKey: true }))).toBeNull();
  });
});

describe("the account button's picture", () => {
  it("is the picture the person uploaded, and none for JSKIT's Gravatar stand-in or no address", () => {
    expect(uploadedPicture({ avatarUrl: "/api/settings/profile/avatar?v=3" })).toBe("/api/settings/profile/avatar?v=3");
    expect(uploadedPicture({ avatarUrl: "/api/settings/profile/avatar" })).toBe("/api/settings/profile/avatar");
    expect(uploadedPicture({ avatarUrl: "https://www.gravatar.com/avatar/abc?d=mp&s=64" })).toBe("");
    expect(uploadedPicture({ avatarUrl: "" })).toBe("");
    expect(uploadedPicture({})).toBe("");
    expect(uploadedPicture(null)).toBe("");
  });
});

// AltGr, which some keyboards need for braces, brackets, @ and letters like ń, reaches the page as Ctrl+Alt on Windows: a key
// typed with it is the person's character, never a shortcut, and shows no chat numbers.
describe("keys typed with AltGr", () => {
  const altGr = (code) => ({ code, key: "x", ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, getModifierState: (name) => name === "AltGraph" });

  it("match no shortcut", () => {
    expect(["Digit7", "Digit8", "KeyN", "KeyB", "KeyW"].map((code) => matchShortcut(altGr(code)))).toEqual([null, null, null, null, null]);
    expect(matchShortcut({ ...altGr("KeyN"), getModifierState: () => false })).toEqual({ action: "newBot" });
  });

  it("show no chat numbers and open no chat", () => {
    const { keys, held, selected, unmount } = shellKeys();
    keys.keydown({ ...altGr("Digit2"), preventDefault() {} });
    expect([held(), selected]).toEqual([false, []]);
    unmount();
  });
});

// Escape in the message box leaves the box (useComposerKeys blurs it); the same press doesn't also close the details
// docked beside the chat, which a second Escape does.
describe("Escape in the message box", () => {
  it("leaves the details open, and a second Escape outside the box closes them", () => {
    const { keys, closed, unmount } = shellKeys();
    const box = { tagName: "TEXTAREA" };
    keys.keydown({ key: "Escape", code: "Escape", target: box, getModifierState: () => false, preventDefault() {} });
    expect(closed).toEqual([]);
    keys.keydown({ key: "Escape", code: "Escape", target: { tagName: "BODY" }, getModifierState: () => false, preventDefault() {} });
    expect(closed).toEqual(["details"]);
    unmount();
  });
});

/** The shell's keys mounted on a page whose message box has just lost focus (document.activeElement is the body). */
function shellKeys() {
  const keys = {};
  vi.stubGlobal("window", { addEventListener: (name, listener) => { keys[name] = listener; }, removeEventListener() {} });
  vi.stubGlobal("document", { activeElement: { tagName: "BODY" }, querySelector: () => null });
  const selected = [];
  const closed = [];
  let state = null;
  const mounted = bareMount({
    setup() {
      state = useShellKeys({
        actions: {}, visualOrder: ref(["1", "2"]), currentChatId: () => "1", selectChat: (id) => selected.push(id),
        selectIndex: (index) => selected.push(index), paletteOpen: ref(false), overlayOpen: () => false,
        detailsDismissable: () => true, closeDetails: () => closed.push("details"), releaseDictation: () => {}
      });
      return () => null;
    }
  });
  return {
    keys, selected, closed, held: () => state.positionHints.value,
    unmount: () => { mounted.unmount(); vi.unstubAllGlobals(); }
  };
}
