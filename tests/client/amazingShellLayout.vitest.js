import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Amazing mode shows nothing of Classic by accident (D-322): no details panel beside or over the chat, however the
// person left it in Classic and whatever key they press, and no intro slides before the shell. The window's width is a
// stand-in for Vuetify's display, which the test sets; what is kept is the person's shell preferences.
const display = vi.hoisted(() => ({ width: null }));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  display.width = ref(1440);
  return { useDisplay: () => ({ width: display.width }) };
});
const { computeShellGeometry } = await import("../../src/components/mercbot/shellGeometry.js");
const { useShellLayout } = await import("../../src/components/mercbot/useShellLayout.js");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
const { showsIntroSlides } = await import("../../src/components/mercbot/shellChat.js");

const WIDE = { viewportWidth: 1440, compact: false, sidebarWidth: 280, detailsOpen: true, detailsWidth: 320 };

beforeEach(() => {
  display.width.value = 1440;
  Object.assign(shellPreferences, { mode: "classic", compact: false, sidebarWidth: 280, detailsOpen: true, detailsWidth: 320, dockWidth: 440 });
});

// Each layout mounted is unmounted as its test ends, so none goes on watching the shell preferences the next test resets.
const mounted = [];
afterEach(() => {
  for (const one of mounted.splice(0)) one.unmount();
});

/** The layout mounted in a shell. */
function layout() {
  let state = null;
  mounted.push(bareMount({ setup() { state = useShellLayout(); return () => null; } }));
  return state;
}

describe("the shell's columns in amazing mode", () => {
  it("docks no details and counts no sidebar, the chat taking the window", () => {
    expect(computeShellGeometry({ ...WIDE, amazing: true })).toMatchObject({ detailsVisible: false, detailsWidth: 0, sidebarWidth: 0, chatWidth: 1440 });
  });

  it("leaves Classic's columns as they were", () => {
    expect(computeShellGeometry(WIDE)).toMatchObject({ detailsVisible: true, detailsWidth: 320, sidebarWidth: 280, chatWidth: 840 });
  });
});

describe("the details panel in amazing mode", () => {
  it("never shows, though Classic left it open", () => {
    shellPreferences.mode = "amazing";
    expect(layout().detailsShown.value).toBe(false);
  });

  it("isn't opened by its shortcut or anything asking for it, and Classic finds it as it was left", () => {
    shellPreferences.mode = "amazing";
    shellPreferences.detailsOpen = false;
    const shell = layout();
    shell.showDetails();
    expect([shell.detailsShown.value, shellPreferences.detailsOpen]).toEqual([false, false]);
    shellPreferences.mode = "classic";
    expect(shell.detailsShown.value).toBe(false);
  });

  it("comes back in Classic as it was left open there", () => {
    shellPreferences.mode = "amazing";
    const shell = layout();
    shellPreferences.mode = "classic";
    expect(shell.detailsShown.value).toBe(true);
  });
});

describe("the intro slides", () => {
  it("show to a first home in Classic, and never in amazing mode", () => {
    expect(showsIntroSlides(1, { introSlides: true }, "classic")).toBe(true);
    expect(showsIntroSlides(1, { introSlides: true }, "")).toBe(true);
    expect(showsIntroSlides(1, { introSlides: true }, "amazing")).toBe(false);
  });
});
