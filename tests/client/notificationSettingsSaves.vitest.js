import { computed } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings → Notifications (D-133, D-262): push-core keeps a person's settings whole, so each save sends all of them.
// Two changes made quickly reach the server one after the other, the second with both, so an older save can never land
// after a newer one and undo it; a refused save puts back what the server last kept. The settings route is a stand-in
// that keeps what it's sent and answers when the test says.
const server = vi.hoisted(() => ({ calls: [], kept: null }));
const PUSH = { enabled: true, publicKey: "key", devices: [], settings: { results: true, waiting: true, messages: true, showText: true, quietFrom: null, quietTo: null } };
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  saidByServer: (_error, words) => words,
  accountApi: {
    push: async () => PUSH,
    savePushSettings: (settings) => new Promise((resolve, reject) => server.calls.push({
      settings: { ...settings },
      keep: () => {
        server.kept = { ...settings };
        resolve({ ...settings });
      },
      refuse: () => reject(new Error("Request failed with status 503."))
    }))
  }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: () => "",
  useAppInstall: () => ({ thisDeviceIn: async () => "", permission: async () => "default", needsInstallForPush: computed(() => false), pushSupported: computed(() => true) })
}));
vi.mock("../../src/components/mercbot/notifyNudge.js", () => ({ notifyNudge: { noReminders: false }, notificationsChanged: () => {}, setNoReminders: () => {} }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");

async function opened() {
  server.calls = [];
  server.kept = null;
  const page = bareMount(MercbotSettingsNotifications);
  await nextTurn();
  return page;
}

describe("the notification settings' saves", () => {
  it("sends two quick changes one after the other, the second with both", async () => {
    const page = await opened();
    page.setup.results = false;
    page.setup.waiting = false;
    expect(server.calls.map((call) => call.settings.results)).toEqual([false]);
    server.calls[0].keep();
    await nextTurn();
    expect(server.calls.map((call) => [call.settings.results, call.settings.waiting])).toEqual([[false, true], [false, false]]);
    server.calls[1].keep();
    await nextTurn();
    expect([server.kept.results, server.kept.waiting, page.setup.results, page.setup.waiting]).toEqual([false, false, false, false]);
    page.unmount();
  });

  it("puts back what the server last kept when a save is refused, and says so", async () => {
    const page = await opened();
    page.setup.results = false;
    page.setup.waiting = false;
    server.calls[0].keep();
    await nextTurn();
    server.calls[1].refuse();
    await nextTurn();
    expect([page.setup.results, page.setup.waiting, page.setup.problem]).toEqual([false, true, "That setting couldn't be saved. Try again."]);
    page.unmount();
  });
});
