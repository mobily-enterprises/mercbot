import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The shell's layout actions (useShellLayout.js): dragging the sidebar's, the details' and the app dock's edges, the
// details floating where they can't dock, and the phone's drawer. The window's width is a stand-in for Vuetify's
// display, which the test sets; what is kept is the person's shell preferences.
const display = vi.hoisted(() => ({ width: null }));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  display.width = ref(1280);
  return { useDisplay: () => ({ width: display.width }) };
});
const { useShellLayout } = await import("../../src/components/mercbot/useShellLayout.js");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");

const PREFERENCES = { compact: false, sidebarWidth: 280, detailsOpen: false, detailsWidth: 320, dockWidth: 440 };

beforeEach(() => {
  display.width.value = 1280;
  Object.assign(shellPreferences, PREFERENCES);
});

// Each test's layout is unmounted after it, so no earlier test's watchers see the width the next test sets.
const mounted = [];
afterEach(() => {
  for (const shell of mounted.splice(0)) shell.unmount();
});

/** The layout mounted in a shell, an app kept beside the chats when `dockOpen`. */
function layout({ dockOpen = false } = {}) {
  let state = null;
  mounted.push(bareMount({ setup() { state = useShellLayout({ dockOpen: () => dockOpen }); return () => null; } }));
  return state;
}

describe("dragging the sidebar's edge", () => {
  it("makes the sidebar the rail, at its least width, when let go left of where it collapses", () => {
    layout().resizeSidebar({ x: 209 });
    expect([shellPreferences.compact, shellPreferences.sidebarWidth]).toEqual([true, 240]);
  });

  it("keeps the sidebar where it was let go, just past where it collapses, at its least width", () => {
    layout().resizeSidebar({ x: 210 });
    expect([shellPreferences.compact, shellPreferences.sidebarWidth]).toEqual([false, 240]);
  });

  it("keeps the sidebar as wide as it was dragged, its edge's pixel included", () => {
    layout().resizeSidebar({ x: 299.6 });
    expect(shellPreferences.sidebarWidth).toBe(301);
  });

  it("brings the full sidebar back from the rail when its edge is dragged past where it collapses", () => {
    shellPreferences.compact = true;
    layout().resizeSidebar({ x: 299.6 });
    expect([shellPreferences.compact, shellPreferences.sidebarWidth]).toEqual([false, 301]);
  });

  it("stops the sidebar at its widest", () => {
    layout().resizeSidebar({ x: 900 });
    expect(shellPreferences.sidebarWidth).toBe(400);
  });
});

describe("dragging the details' edge", () => {
  it("keeps the details as wide as from the edge to the window's right", () => {
    Object.assign(shellPreferences, { detailsOpen: true });
    layout().resizeDetails({ x: 980 });
    expect([shellPreferences.detailsOpen, shellPreferences.detailsWidth]).toEqual([true, 300]);
  });

  it("stops the details at their least and widest widths", () => {
    Object.assign(shellPreferences, { detailsOpen: true });
    const shell = layout();
    shell.resizeDetails({ x: 1030 });
    const least = shellPreferences.detailsWidth;
    shell.resizeDetails({ x: 600 });
    expect([least, shellPreferences.detailsWidth]).toEqual([280, 336]);
  });

  it("closes the details, back at their least width, when dragged narrower than they close", () => {
    Object.assign(shellPreferences, { detailsOpen: true });
    layout().resizeDetails({ x: 1046 });
    expect([shellPreferences.detailsOpen, shellPreferences.detailsWidth]).toEqual([false, 280]);
  });

  it("keeps the details open at the width they close below", () => {
    Object.assign(shellPreferences, { detailsOpen: true });
    layout().resizeDetails({ x: 1045 });
    expect([shellPreferences.detailsOpen, shellPreferences.detailsWidth]).toEqual([true, 280]);
  });
});

describe("dragging the app dock's edge", () => {
  it("keeps the dock as wide as from its edge to the details", () => {
    Object.assign(shellPreferences, { detailsOpen: true, detailsWidth: 320 });
    const shell = layout({ dockOpen: true });
    shell.resizeDock({ x: 460 });
    expect([shell.geometry.value.detailsWidth, shellPreferences.dockWidth]).toEqual([320, 500]);
  });

  it("stops the dock at its least and widest widths", () => {
    const shell = layout({ dockOpen: true });
    shell.resizeDock({ x: 1000 });
    const least = shellPreferences.dockWidth;
    shell.resizeDock({ x: 100 });
    expect([least, shellPreferences.dockWidth]).toEqual([360, 760]);
  });
});

describe("the details where they can't dock", () => {
  it("float over the chat when asked for in a window too narrow to dock them", () => {
    display.width.value = 800;
    const shell = layout();
    shell.showDetails();
    expect([shell.geometry.value.detailsVisible, shell.detailsShown.value]).toEqual([false, true]);
  });

  it("dock, and float no more, once the window is wide enough", async () => {
    display.width.value = 800;
    const shell = layout();
    shell.showDetails();
    display.width.value = 1280;
    await nextTick();
    display.width.value = 800;
    expect([shellPreferences.detailsOpen, shell.detailsShown.value]).toEqual([true, false]);
  });

  it("close, floating or not, with Close", () => {
    display.width.value = 800;
    const shell = layout();
    shell.showDetails();
    shell.closeDetails();
    expect([shellPreferences.detailsOpen, shell.detailsShown.value]).toEqual([false, false]);
  });
});

describe("the phone's drawer", () => {
  it("closes once the window is wider than a phone's", async () => {
    display.width.value = 599;
    const shell = layout();
    shell.drawerOpen.value = true;
    display.width.value = 600;
    await nextTick();
    expect(shell.drawerOpen.value).toBe(false);
  });

  it("stays open while the window stays a phone's", async () => {
    display.width.value = 599;
    const shell = layout();
    shell.drawerOpen.value = true;
    display.width.value = 420;
    await nextTick();
    expect(shell.drawerOpen.value).toBe(true);
  });
});
