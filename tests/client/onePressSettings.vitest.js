import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings' actions pressed twice while the first request runs are sent once: a recurring task's switch, Send a test
// notification, a device's Remove, Reset your chats' computers, an app's API credentials' Save and an account's request
// pace. Each control is pending meanwhile (v-pending, never `disabled`, which would drop the keyboard's place) and takes
// the next press once the answer came. The routes are stand-ins whose answers each test releases; the directive is a
// browser's, so the components get a stand-in.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const held = vi.hoisted(() => ({ calls: [] }));
/** A route that waits until the test answers it, noting each call. */
const hold = (name) => (...args) => new Promise((resolve, reject) => held.calls.push({ name, args, resolve, reject }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    recurringTasks: async () => ({
      tasks: [{
        kind: "routine", id: "1", name: "Weather", bot: null, where: { chatId: "5", chatTitle: "Team" }, schedule: "Every day at 7:00",
        state: "running", cost: null, can: { pause: true, resume: true, edit: true, delete: true }
      }],
      others: null,
      notListedNano: 0,
      costScope: "all"
    })
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { switchRoutine: hold("switchRoutine") } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => ({ homeChanges: (await vi.importActual("vue")).ref(0) }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: {
    push: async () => ({ enabled: true, publicKey: "k", settings: {}, devices: [{ id: "d1", endpoint: "e1", label: "This laptop", createdAt: "2026-11-01T10:00:00Z" }, { id: "d2", endpoint: "e2", label: "Phone", createdAt: "2026-11-01T10:00:00Z" }] }),
    removePushDevice: hold("removePushDevice"),
    resetComputers: hold("resetComputers")
  }
}));
vi.mock("../../src/components/mercbot/appInstall.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return {
    notificationsOutcome: () => "",
    useAppInstall: () => ({
      currentSubscription: async () => ({ endpoint: "e1" }),
      testNotification: hold("testNotification"),
      stopNotifications: hold("stopNotifications"),
      needsInstallForPush: vueRef(false),
      pushSupported: vueRef(true)
    })
  };
});
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { enterCredentials: hold("enterCredentials"), choosePace: hold("choosePace") } }));
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");
const { default: MercbotSettingsComputer } = await import("../../src/components/mercbot/MercbotSettingsComputer.vue");
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");
const { default: MercbotRequestPace } = await import("../../src/components/mercbot/MercbotRequestPace.vue");

afterEach(() => {
  held.calls = [];
});
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const names = () => held.calls.map((call) => call.name);

describe("a recurring task's switch pressed twice", () => {
  it("pauses it once, and takes the next press once the answer came", async () => {
    const page = bareMount(MercbotSettingsRecurringTasks, { onFailure: () => {}, onNotify: () => {} });
    await settled();
    const weather = page.setup.list.tasks[0];
    page.setup.toggle(weather);
    page.setup.toggle(weather);
    expect(names()).toEqual(["switchRoutine"]);
    held.calls[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await settled();
    page.setup.toggle(weather);
    expect(names()).toEqual(["switchRoutine", "switchRoutine"]);
    page.unmount();
  });
});

describe("Notifications' actions pressed twice", () => {
  async function opened() {
    const page = bareMount(MercbotSettingsNotifications, { onNotify: () => {} });
    await settled();
    return page;
  }

  it("sends one test notification, Sending… meanwhile", async () => {
    const page = await opened();
    page.setup.test();
    page.setup.test();
    expect([names(), page.setup.testing]).toEqual([["testNotification"], true]);
    held.calls[0].resolve(true);
    await settled();
    page.setup.test();
    expect([names(), page.setup.testing]).toEqual([["testNotification", "testNotification"], true]);
    page.unmount();
  });

  it("removes a device once, Removing… meanwhile", async () => {
    const page = await opened();
    const phone = page.setup.push.devices[1];
    page.setup.forget(phone);
    page.setup.forget(phone);
    expect([names(), page.setup.forgetting]).toEqual([["removePushDevice"], "d2"]);
    held.calls[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await settled();
    expect(page.setup.forgetting).toBe("");
    page.unmount();
  });
});

describe("Reset your chats' computers asked twice", () => {
  it("resets them once", async () => {
    const page = bareMount(MercbotSettingsComputer, { onNotify: () => {}, onFailure: () => {} });
    page.setup.reset();
    page.setup.reset();
    expect(names()).toEqual(["resetComputers"]);
    held.calls[0].resolve({ reset: 2 });
    await settled();
    page.setup.reset();
    expect(names()).toEqual(["resetComputers", "resetComputers"]);
    page.unmount();
  });
});

describe("an app's credentials and request pace pressed twice", () => {
  const plugin = { id: "sedna", name: "Sedna", credentials: { help: "", fields: [{ id: "key", label: "Key" }] } };

  it("checks the credentials once", async () => {
    const page = bareMount(MercbotCredentialsForm, { plugin, account: { id: "4" }, onSaved: () => {} });
    page.setup.save();
    page.setup.save();
    expect(names()).toEqual(["enterCredentials"]);
    page.unmount();
  });

  it("changes an account's pace once, and takes the next choice once the answer came", async () => {
    const changed = ref([]);
    const account = { id: "4", pace: "gentle", canChange: true, label: "work" };
    const page = bareMount(MercbotRequestPace, { plugin, accounts: [account], onChanged: (plugins) => (changed.value = plugins) });
    page.setup.choose(account, "fast");
    page.setup.choose(account, "normal");
    expect(held.calls.map((call) => call.args)).toEqual([["4", "fast"]]);
    expect(page.setup.choosing).toBe("4:fast");
    held.calls[0].resolve({ plugins: [] });
    await settled();
    page.setup.choose(account, "normal");
    expect(held.calls.map((call) => call.args)).toEqual([["4", "fast"], ["4", "normal"]]);
    page.unmount();
  });
});
