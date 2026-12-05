import { computed } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// Settings → General → Notifications inside a phone app, whose web view has no browser Notification: turning this
// device's notifications on asks the phone (appInstall.js, push-web's native client), and the switch then shows this
// device on, as in a browser. The push routes are stand-ins: the device the phone registered is listed once allowed.
const device = vi.hoisted(() => ({ allowed: false, permission: "default" }));
const PHONE = { id: "device-1", kind: "fcm", label: "Pixel", createdAt: "2026-12-04T10:00:00.000Z" };
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  saidByServer: (error, words) => error?.message || words,
  accountApi: {
    push: async () => ({
      enabled: true,
      publicKey: "",
      devices: device.allowed ? [PHONE] : [],
      settings: { kindsOff: [], showText: true, quietFrom: null, quietTo: null }
    })
  }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: (outcome) => (outcome === "allowed" ? "" : "Notifications weren't allowed."),
  useAppInstall: () => ({
    thisDeviceIn: async (devices) => devices[0]?.id || "",
    // The phone's own answer (appInstall.js permission): granted once allowed here.
    permission: async () => (device.allowed ? "granted" : device.permission),
    allowNotifications: async () => {
      device.allowed = true;
      return "allowed";
    },
    openUnblockGuide: () => {},
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true)
  })
}));
vi.mock("../../src/components/mercbot/notifyNudge.js", () => ({ notifyNudge: { noReminders: false }, notificationsChanged: () => {}, setNoReminders: () => {} }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");

beforeEach(() => {
  Object.assign(device, { allowed: false, permission: "default" });
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
});
afterEach(() => vi.unstubAllGlobals());

/** Settings → Notifications as the person sees it once the server and the phone have answered: its HTML and state. */
const settingsShown = () => rendered(MercbotSettingsNotifications, {}, (setup) => setup.load());

describe("notifications in a phone app", () => {
  it("turn on with the phone's own question, with no browser Notification there, and show this device on", async () => {
    expect(globalThis.Notification).toBeUndefined();
    const notify = vi.fn();
    const page = bareMount(MercbotSettingsNotifications, { onNotify: notify });
    await nextTurn();
    page.setup.allowed = true;
    await nextTurn();
    await nextTurn();
    expect([page.setup.problem, page.setup.allowed, notify.mock.calls]).toEqual(["", true, [["Notifications are on for this device"]]]);
    page.unmount();
  });

  // A test notification is the browser's (its service worker shows it), which a phone app doesn't have.
  it("offer no test notification, with this device's notifications on", async () => {
    device.allowed = true;
    const { html, setup } = await settingsShown();
    expect([setup.thisDeviceId, html.includes("Notifications on this device"), html.includes("Send a test notification")]).toEqual(["device-1", true, false]);
  });

  it("say a phone that was told no is blocked, and that its Settings allow them again, with Show me how", async () => {
    device.permission = "denied";
    const { text, setup } = await settingsShown();
    expect(setup.blocker).toBe("Notifications are blocked for Mercbot on this phone. Only the phone's Settings can allow them again.");
    expect(text).toContain("Show me how");
  });
});
