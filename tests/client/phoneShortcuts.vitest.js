import { afterEach, describe, expect, it } from "vitest";
import { configurePhoneShortcuts, showHomeShortcuts } from "../../src/components/mercbot/phoneShortcuts.js";

// The phone app's shortcuts (phoneShortcuts.js): inside an app, the home the person is in, its Files and its Apps; on
// the web (no shortcuts capability) nothing happens. A tapped one is opened by JSKIT's mobile runtime, once
// (phoneAppShell.vitest.js). A stand-in for JSKIT's mobile.appShortcuts records what it was given.
function phoneApp() {
  const shown = [];
  configurePhoneShortcuts({ available: true, set: async (list) => shown.push(list), onShortcut: () => () => {} });
  return { shown };
}

afterEach(() => configurePhoneShortcuts(null));

describe("the phone app's shortcuts", () => {
  it("are the home the person is in, its Files and its Apps, and none outside a home", async () => {
    const { shown } = phoneApp();
    await showHomeShortcuts("rossi");
    await showHomeShortcuts("");
    expect(shown.map((list) => list.map((shortcut) => shortcut.path))).toEqual([["/w/rossi", "/w/rossi/files", "/w/rossi/apps"], []]);
  });

  // On the web JSKIT's appShortcuts is there but not available.
  it("do nothing on the web", async () => {
    const shown = [];
    configurePhoneShortcuts({ available: false, set: async (list) => shown.push(list), onShortcut: () => () => {} });
    await showHomeShortcuts("rossi");
    expect(shown).toEqual([]);
  });
});
