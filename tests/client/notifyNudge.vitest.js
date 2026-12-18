import { describe, expect, it } from "vitest";
import { browserOf } from "../../src/components/mercbot/appInstall.js";
import { BAR_AGAIN_MS, nudgeFor } from "../../src/components/mercbot/notifyNudge.js";

// While notifications are off on a device, Mercbot asks as it opens, then shows a bar at the top, back an hour after
// it's put away, until they're on there or the person says not to remind them (the owner, 29 Nov).
const NOW = 10 * BAR_AGAIN_MS;
const off = { enabled: true, supported: true, needsInstall: false, permission: "default", registered: false, noReminders: false, asked: false, dismissedAt: null, now: NOW };
const none = { ask: false, bar: false, what: "" };

describe("notifications off on a device", () => {
  it("are asked about as Mercbot opens, before any bar", () => {
    expect(nudgeFor(off)).toEqual({ ask: true, bar: false, what: "turnOn" });
  });

  it("wait to be asked, with no bar, while a dialog of a part of the shell is open, and are asked once it closes", () => {
    expect(nudgeFor({ ...off, held: true })).toEqual({ ask: false, bar: false, what: "turnOn" });
    expect(nudgeFor({ ...off, held: false })).toEqual({ ask: true, bar: false, what: "turnOn" });
  });

  it("once asked, show the bar, and once it's put away, again only an hour later", () => {
    expect(nudgeFor({ ...off, asked: true })).toEqual({ ask: false, bar: true, what: "turnOn" });
    expect(nudgeFor({ ...off, asked: true, dismissedAt: NOW - BAR_AGAIN_MS + 1 }).bar).toBe(false);
    expect(nudgeFor({ ...off, asked: true, dismissedAt: NOW - BAR_AGAIN_MS }).bar).toBe(true);
  });

  it("on an iPhone or iPad not on the Home Screen, ask and remind to put it there", () => {
    expect(nudgeFor({ ...off, supported: false, needsInstall: true })).toEqual({ ask: true, bar: false, what: "install" });
  });

  it("refused in the browser, aren't asked (the browser won't), but the bar says how to allow them", () => {
    expect(nudgeFor({ ...off, permission: "denied" })).toEqual({ ask: false, bar: true, what: "blocked" });
  });

  it("say nothing once on here, when the person said not to remind them, or where nothing can be sent or shown", () => {
    expect(nudgeFor({ ...off, registered: true })).toEqual(none);
    expect(nudgeFor({ ...off, noReminders: true })).toEqual(none);
    expect(nudgeFor({ ...off, enabled: false })).toEqual(none);
    expect(nudgeFor({ ...off, supported: false })).toEqual(none);
  });

  it("say nothing inside another page's frame, where browsers report them blocked and never let Mercbot turn them on", () => {
    expect(nudgeFor({ ...off, permission: "denied", framed: true })).toEqual(none);
    expect(nudgeFor({ ...off, framed: true })).toEqual(none);
  });
});

// The steps for allowing blocked notifications again are the browser's own (MercbotInstallGuide.vue).
describe("the browser a blocked device is told about", () => {
  it("is named as the person knows it", () => {
    expect(browserOf("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge");
    expect(browserOf("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0")).toBe("Firefox");
    expect(browserOf("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")).toBe("Chrome");
    expect(browserOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15")).toBe("Safari");
  });
});
