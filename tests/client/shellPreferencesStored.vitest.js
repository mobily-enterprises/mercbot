import { afterEach, describe, expect, it, vi } from "vitest";

// The shell's choices kept on this device (shellPreferences.js, localStorage "mercbot.shell") come back as the page
// loads, each only as one of its own choices: a value an older page, another copy or a hand edit left is its default.
// The language and time zone in use are the person's, or the browser's while they chose none ("system", "auto"); this
// run's browser is en-US in UTC (viewerDefaults.js). The browser's storage is a stand-in holding what the test stored,
// and the module is loaded fresh over it, as a page load reads it.
afterEach(() => {
  vi.resetModules();
});

/** The preferences module as a page loads it, with `stored` kept on the device. */
async function loadedWith(stored) {
  const kept = new Map([["mercbot.shell", JSON.stringify(stored)]]);
  vi.stubGlobal("window", { localStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) } });
  vi.resetModules();
  return import("../../src/components/mercbot/shellPreferences.js");
}
const pick = (preferences, keys) => Object.fromEntries(keys.map((key) => [key, preferences[key]]));
const KEYS = ["accent", "voiceRate", "detailsTab", "folded", "language", "timeZone"];

describe("the shell's choices kept on this device", () => {
  it("come back as their defaults when what was kept isn't one of their choices", async () => {
    const { shellPreferences } = await loadedWith({ accent: "red", voiceRate: 3, detailsTab: "x", folded: [1], language: "", timeZone: "" });
    expect(pick(shellPreferences, KEYS)).toEqual({ accent: "bot", voiceRate: 1, detailsTab: "details", folded: {}, language: "system", timeZone: "auto" });
  });

  it("come back as kept when each is one of their choices", async () => {
    const folded = { rossi: { rooms: true, people: false, bots: true } };
    const { shellPreferences } = await loadedWith({ accent: "black", voiceRate: 1.25, detailsTab: "library", folded, language: "it", timeZone: "Europe/Rome" });
    expect(pick(shellPreferences, KEYS)).toEqual({ accent: "black", voiceRate: 1.25, detailsTab: "library", folded, language: "it", timeZone: "Europe/Rome" });
  });

  it("put the person's own language and time zone in use", async () => {
    const { currentLanguage, currentTimeZone } = await loadedWith({ language: "it", timeZone: "Europe/Rome" });
    expect([currentLanguage(), currentTimeZone()]).toEqual(["it", "Europe/Rome"]);
  });

  it("put the browser's language and time zone in use while the person chose none", async () => {
    const { currentLanguage, currentTimeZone, detectedTimeZone } = await loadedWith({ language: "system", timeZone: "auto" });
    expect([currentLanguage(), currentTimeZone(), detectedTimeZone()]).toEqual(["en-US", "UTC", "UTC"]);
  });
});
