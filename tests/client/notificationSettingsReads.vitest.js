import { computed } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → General → Notifications (D-133): what it reads as it opens and as another device is removed. The push
// routes and this browser's subscription are stand-ins that count what is asked and answer when the test says.
const server = vi.hoisted(() => ({ reads: [], subscriptions: [], removals: [] }));
const PUSH = {
  enabled: true,
  publicKey: "key",
  devices: [{ id: "1", endpoint: "here", label: "This laptop", createdAt: "2026-12-01T10:00:00Z" }, { id: "2", endpoint: "there", label: "Phone", createdAt: "2026-12-01T10:00:00Z" }],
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
    currentSubscription: () => new Promise((resolve) => server.subscriptions.push(resolve)),
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true)
  })
}));
vi.mock("../../src/components/mercbot/notifyNudge.js", () => ({ notifyNudge: { noReminders: false }, notificationsChanged: () => {}, setNoReminders: () => {} }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Opens the section and answers its reads: the server's settings, and this browser's subscription. */
async function opened() {
  server.reads.length = 0;
  server.subscriptions.length = 0;
  server.removals.length = 0;
  const page = bareMount(MercbotSettingsNotifications);
  await settle();
  const asked = { reads: server.reads.length, subscriptions: server.subscriptions.length };
  server.reads.splice(0).forEach((resolve) => resolve(PUSH));
  await settle();
  server.subscriptions.splice(0).forEach((resolve) => resolve({ endpoint: "here" }));
  await settle();
  return { page, asked };
}

describe("the notification settings' reads", () => {
  it("asks for the server's settings and this browser's subscription together as it opens", async () => {
    const { page, asked } = await opened();
    expect(asked).toEqual({ reads: 1, subscriptions: 1 });
    expect(page.setup.thisDevice.id).toBe("1");
    page.unmount();
  });

  it("shows what is left after removing another device from the removal's answer, without reading the settings again", async () => {
    const { page } = await opened();
    page.setup.forget(PUSH.devices[1]);
    await settle();
    expect([server.removals, server.reads.length, page.setup.push.devices.map((device) => device.id)]).toEqual([["2"], 0, ["1"]]);
    page.unmount();
  });
});
