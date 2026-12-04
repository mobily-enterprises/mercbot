import { afterEach, describe, expect, it, vi } from "vitest";

// Mercbot as an installed app on this device (D-133): turning notifications on and off through JSKIT's push-web
// (D-262; a stand-in for its client here), under the name the person knows the device by, with Mercbot's own outcomes
// and words; and Mercbot inside a phone app.
vi.mock("../../src/components/mercbot/accountApi.js", () => ({ accountApi: { removePushDevice: vi.fn(async () => ({})) } }));
const { accountApi } = await import("../../src/components/mercbot/accountApi.js");

/** push-web's client, as appInstall.js uses it: `enable` answers as `enabling` does, this device registered or not. */
function pushClientWith({ available = true, enabling = async () => ({ id: "1" }), current = null } = {}) {
  return {
    available,
    enable: vi.fn(enabling),
    disable: vi.fn(async () => {}),
    current: vi.fn(async () => current),
    isCurrent: vi.fn(async (device) => device.tokenHash === "mine")
  };
}

/** A browser on Linux, Chrome, with its subscription `kept` (or none), and the app started there with `push`. */
async function browserWith(push, { kept = null, agent = "Chrome/130", native = false, register = async () => ({ pushManager: { getSubscription: async () => kept } }) } = {}) {
  vi.resetModules();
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

afterEach(() => {
  vi.unstubAllGlobals();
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
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await asking).toBe("unavailable");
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
});
