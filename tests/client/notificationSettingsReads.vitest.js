import { computed } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings → General → Notifications (D-133): what it reads as it opens and as another device is removed. The push
// routes are stand-ins that count what is asked and answer when the test says; which device is this one, push-web's
// (appInstall.js thisDeviceIn), is a stand-in too, which counts what it was asked about.
const server = vi.hoisted(() => ({ reads: [], told: [], removals: [] }));
const PUSH = {
  enabled: true,
  publicKey: "key",
  devices: [{ id: "1", tokenHash: "here", label: "This laptop", createdAt: "2026-12-01T10:00:00Z" }, { id: "2", tokenHash: "there", label: "Phone", createdAt: "2026-12-01T10:00:00Z" }],
  settings: { results: true, waiting: true, messages: true, showText: true, quietFrom: null, quietTo: null }
};
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  saidByServer: (_error, words) => words,
  accountApi: {
    push: () => new Promise((resolve) => server.reads.push(resolve)),
    removePushDevice: async (deviceId) => {
      server.removals.push(deviceId);
      return { ...PUSH, devices: PUSH.devices.filter((device) => device.id !== deviceId) };
    }
  }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: () => "",
  useAppInstall: () => ({
    thisDeviceIn: async (devices) => {
      server.told.push(devices.map((device) => device.id));
      return devices.find((device) => device.tokenHash === "here")?.id || "";
    },
    permission: async () => "default",
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true)
  })
}));
vi.mock("../../src/components/mercbot/notifyNudge.js", () => ({ notifyNudge: { noReminders: false }, notificationsChanged: () => {}, setNoReminders: () => {} }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");

/** Opens the section and answers its read of the server's settings. */
async function opened() {
  server.reads.length = 0;
  server.told.length = 0;
  server.removals.length = 0;
  const page = bareMount(MercbotSettingsNotifications);
  await nextTurn();
  const asked = server.reads.length;
  server.reads.splice(0).forEach((resolve) => resolve(PUSH));
  await nextTurn();
  return { page, asked };
}

describe("the notification settings' reads", () => {
  it("asks for the server's settings once as it opens, and tells this device among the devices it lists", async () => {
    const { page, asked } = await opened();
    expect([asked, server.told]).toEqual([1, [["1", "2"]]]);
    expect(page.setup.thisDevice.id).toBe("1");
    page.unmount();
  });

  it("shows what is left after removing another device from the removal's answer, without reading the settings again", async () => {
    const { page } = await opened();
    page.setup.forget(PUSH.devices[1]);
    await nextTurn();
    expect([server.removals, server.reads.length, page.setup.push.devices.map((device) => device.id)]).toEqual([["2"], 0, ["1"]]);
    page.unmount();
  });
});
