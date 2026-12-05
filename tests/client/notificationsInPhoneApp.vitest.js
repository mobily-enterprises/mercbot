import { computed } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings → General → Notifications inside a phone app, whose web view has no browser Notification: turning this
// device's notifications on asks the phone (appInstall.js, push-web's native client), and the switch then shows this
// device on, as in a browser. The push routes are stand-ins: the device the phone registered is listed once allowed.
const device = vi.hoisted(() => ({ allowed: false }));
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
    allowNotifications: async () => {
      device.allowed = true;
      return "allowed";
    },
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true)
  })
}));
vi.mock("../../src/components/mercbot/notifyNudge.js", () => ({ notifyNudge: { noReminders: false }, notificationsChanged: () => {}, setNoReminders: () => {} }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");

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
});
