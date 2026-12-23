import { afterEach, describe, expect, it, vi } from "vitest";

// Mercbot as an installed app on this device (D-133): turning notifications on and off through JSKIT's push-web
// (D-262; a stand-in for its client here), under the name the person knows the device by, with Mercbot's own outcomes
// and words; and Mercbot inside a phone app.
vi.mock("../../src/components/mercbot/accountApi.js", () => ({ accountApi: { removePushDevice: vi.fn(async () => ({})) } }));
const { accountApi } = await import("../../src/components/mercbot/accountApi.js");
// The install guide's dialog frame draws its words where the server renders them (Vuetify's dialog draws nothing there).
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", async () => {
  const { h } = await vi.importActual("vue");
  return { default: { props: ["open", "title"], setup: (props, { slots }) => () => (props.open ? h("div", [slots.default?.(), slots.actions?.()]) : null) } };
});

/** push-web's client, as appInstall.js uses it: `enable` answers as `enabling` does, this device registered or not. */
function pushClientWith({ available = true, enabling = async () => ({ id: "1" }), current = null, permission = "prompt" } = {}) {
  return {
    available,
    permission: vi.fn(async () => permission),
    enable: vi.fn(enabling),
    disable: vi.fn(async () => {}),
    current: vi.fn(async () => current),
    isCurrent: vi.fn(async (device) => device.tokenHash === "mine")
  };
}

/** A browser on Linux, Chrome, with its subscription `kept` (or none), and the app started there with `push`. */
async function browserWith(push, { kept = null, agent = "Chrome/130", native = false, register = async () => ({ pushManager: { getSubscription: async () => kept } }) } = {}) {
  vi.resetModules();
  vi.unstubAllGlobals();
  if (native) vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  vi.stubGlobal("window", { isSecureContext: true, matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, PushManager: {}, Notification: {} });
  vi.stubGlobal("navigator", {
    userAgent: agent,
    platform: "Linux",
    maxTouchPoints: 0,
    serviceWorker: { register }
  });
  vi.stubGlobal("Notification", { permission: "default", requestPermission: async () => "granted" });
  vi.stubGlobal("PushManager", {});
  const { configurePushClient, startAppInstall, useAppInstall } = await import("../../src/components/mercbot/appInstall.js");
  configurePushClient(push);
  startAppInstall();
  return useAppInstall();
}

/** HTML's words as they read: inline marks (strong, span) dropped, every other tag a space, spaces as one. */
const textOf = (html) => String(html || "").replace(/<!--[\s\S]*?-->|<\/?(?:strong|span)\b[^>]*>/gu, "").replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();

afterEach(() => {
  vi.useRealTimers();
  accountApi.removePushDevice.mockClear();
});

describe("turning notifications on", () => {
  it("registers this device through push-web, named as the person knows it", async () => {
    const push = pushClientWith();
    const app = await browserWith(push, { agent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0" });
    expect(await app.allowNotifications()).toBe("allowed");
    expect(push.enable.mock.calls).toEqual([[{ label: "Firefox on Linux" }]]);
  });

  it("answers refused when the person says no, and unavailable without notifications here", async () => {
    const denied = Object.assign(new Error("Notifications are blocked."), { messageCode: "push.device.permissionDenied" });
    expect(await (await browserWith(pushClientWith({ enabling: async () => { throw denied; } }))).allowNotifications()).toBe("refused");
    expect(await (await browserWith(pushClientWith({ available: false }))).allowNotifications()).toBe("unavailable");
  });

  it("answers unavailable when the browser's push service doesn't answer in 20 seconds", async () => {
    vi.useFakeTimers();
    const app = await browserWith(pushClientWith({ enabling: () => new Promise(() => {}) }));
    const asking = app.allowNotifications();
    const PENDING = Symbol("pending");
    await vi.advanceTimersByTimeAsync(19_999);
    const before = await Promise.race([asking, Promise.resolve(PENDING)]);
    await vi.advanceTimersByTimeAsync(1);
    expect([before, await asking]).toEqual([PENDING, "unavailable"]);
  });

  it("leaves no 20-second wait behind once the device answered, allowed, refused or failed", async () => {
    vi.useFakeTimers();
    const denied = Object.assign(new Error("Notifications are blocked."), { messageCode: "push.device.permissionDenied" });
    const answers = [];
    for (const enabling of [async () => ({ id: "1" }), async () => { throw denied; }, async () => { throw new Error("Network error."); }]) {
      const app = await browserWith(pushClientWith({ enabling }));
      answers.push(await app.allowNotifications().catch((error) => error.message), vi.getTimerCount());
    }
    expect(answers).toEqual(["allowed", 0, "refused", 0, "Network error.", 0]);
  });

  it("says in Mercbot's words when the browser's push service isn't one the server sends to", async () => {
    const refused = Object.assign(new Error("This browser's notification service isn't one this app sends to."), { status: 400, code: "push.device.endpointRefused" });
    const app = await browserWith(pushClientWith({ enabling: async () => { throw refused; } }));
    await expect(app.allowNotifications()).rejects.toMatchObject({
      message: "This browser's notification service isn't one Mercbot can send to. Turn notifications on in Chrome, Edge, Firefox or Safari.",
      status: 400
    });
  });
});

describe("turning notifications off and telling this device", () => {
  it("forgets this device through push-web when it is registered here", async () => {
    const push = pushClientWith({ current: { kind: "webpush", token: "https://fcm.googleapis.com/fcm/send/this" } });
    await (await browserWith(push)).stopNotifications("7");
    expect([push.disable.mock.calls.length, accountApi.removePushDevice.mock.calls]).toEqual([1, []]);
  });

  it("removes the listed device by its id, and drops the browser's own subscription, when push-web holds none", async () => {
    const kept = { unsubscribe: vi.fn(async () => true) };
    const push = pushClientWith();
    await (await browserWith(push, { kept })).stopNotifications("7");
    expect([push.disable.mock.calls.length, kept.unsubscribe.mock.calls.length, accountApi.removePushDevice.mock.calls]).toEqual([0, 1, [["7"]]]);
  });

  it("tells which listed device is this one", async () => {
    const app = await browserWith(pushClientWith());
    expect(await app.thisDeviceIn([{ id: "1", tokenHash: "other" }, { id: "2", tokenHash: "mine" }])).toBe("2");
    expect(await app.thisDeviceIn([{ id: "1", tokenHash: "other" }])).toBe("");
  });
});

describe("what turning notifications on tells the person", () => {
  it("says why when it didn't happen, and nothing when they said no", async () => {
    const { notificationsOutcome } = await import("../../src/components/mercbot/appInstall.js");
    expect(notificationsOutcome("allowed")).toBe("");
    expect(notificationsOutcome("refused")).toBe("");
    expect(notificationsOutcome("unavailable")).toBe("This browser's notification service didn't answer. Try again in a moment, or in another browser.");
  });
});

describe("Mercbot inside a phone app", () => {
  it("counts as installed, starts no web service worker, and has notifications when the app has their plugin", async () => {
    const register = vi.fn(async () => ({}));
    const app = await browserWith(pushClientWith(), { native: true, register });
    expect(register).not.toHaveBeenCalled();
    expect({ invitesInstall: app.invitesInstall.value, canInstall: app.canInstall.value, pushSupported: app.pushSupported.value })
      .toEqual({ invitesInstall: false, canInstall: false, pushSupported: true });
    const without = await browserWith(pushClientWith({ available: false }), { native: true });
    expect(without.pushSupported.value).toBe(false);
  });

  // The phone asks and keeps its own answer (push-web's permission): the page's browser Notification, where a web view
  // has one, says nothing about it. Named as a browser names it, so the question, the bar and Settings read one word.
  it("reads this device's permission from the phone, as a browser names it, and from the browser on the web", async () => {
    const answers = [];
    for (const permission of ["granted", "denied", "prompt", "prompt-with-rationale"]) {
      answers.push(await (await browserWith(pushClientWith({ permission }), { native: true })).permission());
    }
    answers.push(await (await browserWith(pushClientWith({ available: false }), { native: true })).permission());
    answers.push(await (await browserWith(pushClientWith({ permission: "denied" }))).permission());
    expect(answers).toEqual(["granted", "denied", "default", "default", "unsupported", "default"]);
  });

  // Chrome on Android installs Mercbot as an app of its own (a WebAPK, which opens straight to Mercbot) only through
  // Install; Add to Home screen's Create shortcut makes a shortcut that Chrome opens, with Chrome's logo first.
  it("says to install from the browser's menu with Install, never Create shortcut, and how to mend a shortcut", async () => {
    const app = await browserWith(pushClientWith(), { agent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36" });
    await app.install();
    vi.unstubAllGlobals();
    const { default: MercbotInstallGuide } = await import("../../src/components/mercbot/MercbotInstallGuide.vue");
    const { rendered } = await import("./ssrRendered.js");
    const { html } = await rendered(MercbotInstallGuide);
    app.closeGuide();
    expect([textOf(/<ol class="mb-app-guide__steps"[^>]*>([\s\S]*?)<\/ol>/u.exec(html)?.[1]), textOf(/class="mb-app-guide__note"[^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1])]).toEqual([
      "Open Mercbot in a normal tab: a private or incognito tab can't install apps. Open the browser's menu Choose Install app, or Add to Home screen and then Install. Not Create shortcut: a shortcut opens in the browser first.",
      "Already installed? Open Mercbot from its icon on your home screen. If it shows the browser's logo before Mercbot's, it's a shortcut: remove it and install Mercbot as above."
    ]);
  });

  it("shows how to allow blocked notifications in the phone's own Settings: an Android phone's, an iPhone's", async () => {
    const steps = [];
    for (const agent of ["Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"]) {
      const app = await browserWith(pushClientWith({ permission: "denied" }), { native: true, agent });
      app.openUnblockGuide();
      // Drawn as the server draws it, outside the stand-in browser: the guide reads only what the app started with.
      vi.unstubAllGlobals();
      const { default: MercbotInstallGuide } = await import("../../src/components/mercbot/MercbotInstallGuide.vue");
      const { rendered } = await import("./ssrRendered.js");
      const { html } = await rendered(MercbotInstallGuide);
      steps.push(textOf(/<ol[^>]*data-testid="unblock-steps"[^>]*>([\s\S]*?)<\/ol>/u.exec(html)?.[1]), textOf(/class="mb-app-guide__note"[^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1]));
      app.closeGuide();
    }
    expect(steps).toEqual([
      "Open your phone's Settings, then Apps. Choose Mercbot, then Notifications. Turn on Allow notifications, then come back to Mercbot.",
      "Once notifications are blocked, an app can't ask again: only the phone's Settings can allow them.",
      "Open the Settings app, then Notifications. Find Mercbot and turn on Allow Notifications. Come back to Mercbot.",
      "Once notifications are blocked, an app can't ask again: only the phone's Settings can allow them."
    ]);
  });
});
