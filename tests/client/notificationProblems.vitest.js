import { computed } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → General → Notifications (D-133): each change saves at once, and what went wrong last shows under the card.
// The push routes are stand-ins: a settings save fails while the test says so, then saves.
const server = vi.hoisted(() => ({ refuse: true }));
const PUSH = { enabled: true, publicKey: "key", devices: [], settings: { results: false, waiting: true, messages: true, showText: true, quietFrom: null, quietTo: null } };
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  saidByServer: (_error, words) => words,
  accountApi: {
    push: async () => PUSH,
    savePushSettings: async (changes) => {
      if (server.refuse) throw new Error("Request failed with status 500.");
      return { ...PUSH, settings: { ...PUSH.settings, ...changes } };
    }
  }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: () => "",
  useAppInstall: () => ({
    currentSubscription: async () => null,
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true)
  })
}));
vi.mock("../../src/components/mercbot/notifyNudge.js", () => ({ notifyNudge: { noReminders: false }, notificationsChanged: () => {}, setNoReminders: () => {} }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the notification settings' problem line", () => {
  it("clears once the next change saves", async () => {
    const page = bareMount(MercbotSettingsNotifications);
    await settle();
    page.setup.results = true;
    await settle();
    expect(page.setup.problem).toBe("That setting couldn't be saved. Try again.");
    server.refuse = false;
    page.setup.results = true;
    await settle();
    expect([page.setup.problem, page.setup.results]).toEqual(["", true]);
    page.unmount();
  });
});
