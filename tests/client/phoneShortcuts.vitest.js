import { afterEach, describe, expect, it } from "vitest";
import { configurePhoneShortcuts, onPhoneShortcut, showHomeShortcuts } from "../../src/components/mercbot/phoneShortcuts.js";

// The phone app's shortcuts (phoneShortcuts.js): inside an app, the home the person is in, its Files and its Apps, and a
// tapped one opens its page; on the web (no shortcuts capability) nothing happens. A stand-in for JSKIT's
// mobile.appShortcuts records what it was given.
function phoneApp() {
  const shown = [];
  let tapped = null;
  configurePhoneShortcuts({ available: true, set: async (list) => shown.push(list), onShortcut: (handler) => { tapped = handler; return () => {}; } });
  return { shown, tap: (shortcut) => tapped(shortcut) };
}

afterEach(() => configurePhoneShortcuts(null));

describe("the phone app's shortcuts", () => {
  it("are the home the person is in, its Files and its Apps, and none outside a home", async () => {
    const { shown } = phoneApp();
    await showHomeShortcuts("rossi");
    await showHomeShortcuts("");
    expect(shown.map((list) => list.map((shortcut) => shortcut.path))).toEqual([["/w/rossi", "/w/rossi/files", "/w/rossi/apps"], []]);
  });

  it("open their page when tapped", () => {
    const { tap } = phoneApp();
    const opened = [];
    onPhoneShortcut((path) => opened.push(path));
    tap({ id: "files", path: "/w/rossi/files" });
    expect(opened).toEqual(["/w/rossi/files"]);
  });

  it("do nothing on the web", async () => {
    configurePhoneShortcuts(null);
    await showHomeShortcuts("rossi");
    expect(typeof onPhoneShortcut(() => {})).toBe("function");
  });
});
