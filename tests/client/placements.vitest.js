import { describe, expect, it } from "vitest";
import getPlacements from "../../src/placement.js";

describe("account app placement composition", () => {
  it("exposes account controls and settings sections", () => {
    const ids = getPlacements().map((placement) => placement.id);

    expect(ids).toContain("auth.profile.widget");
    expect(ids).toContain("users.profile.menu.settings");
    expect(ids).toContain("users.account.settings.profile");
    expect(ids).toContain("users.account.settings.preferences");
  });

  // Your account keeps what is the person's own (Profile, their homes, the preferences Settings lacks, their
  // notifications): the bots' rules and Spending are Settings → Permissions' and Settings → Spending's, so they aren't
  // here twice (UX pass, SR-Q1).
  it("lists Profile, Your homes, Preferences and Notifications, never Settings' Bots rules or Spending again", () => {
    const sections = getPlacements().filter((placement) => placement.target === "settings.sections" && placement.owner === "account-settings");
    expect(sections.map((placement) => placement.props.title)).toEqual(["Profile", "Your homes", "Preferences", "Notifications"]);
  });

  // A person's own copy (D-81) is opened with its key: nobody signs in or out of it. A copy built on Mercbot adds its
  // own links (src/placementExtensions.js).
  it("offers no signing in or out", () => {
    const menu = getPlacements().filter((placement) => placement.target === "auth.profile-menu");
    expect(menu.map((placement) => placement.props?.label)).toEqual(["Your account"]);
  });
});

// JSKIT's "please update" screen for a phone app below the server's version floor: placed in the shell's status area
// inside a phone app only, so a web page never loads it.
describe("the phone app's please update screen", () => {
  const updateScreen = () => getPlacements().find((placement) => placement.id === "mobile.update-required");

  it("is JSKIT's screen in the shell's status area", () => {
    expect(updateScreen()).toMatchObject({ target: "shell.status", kind: "component", componentToken: "mobile.web.update-required" });
  });

  it("shows inside a phone app and never on the web", () => {
    expect(updateScreen().when({})).toBe(false);
    globalThis.Capacitor = { isNativePlatform: () => true };
    try {
      expect(updateScreen().when({})).toBe(true);
    } finally {
      delete globalThis.Capacitor;
    }
  });
});
