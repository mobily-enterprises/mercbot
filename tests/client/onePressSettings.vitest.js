import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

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
    push: async () => ({ enabled: true, publicKey: "k", settings: {}, devices: [{ id: "d1", tokenHash: "e1", label: "This laptop", createdAt: "2026-11-01T10:00:00Z" }, { id: "d2", tokenHash: "e2", label: "Phone", createdAt: "2026-11-01T10:00:00Z" }] }),
    removePushDevice: hold("removePushDevice"),
    resetComputers: hold("resetComputers")
  }
}));
vi.mock("../../src/components/mercbot/appInstall.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return {
    notificationsOutcome: () => "",
    useAppInstall: () => ({
      thisDeviceIn: async () => "d1",
      permission: async () => "granted",
      testNotification: hold("testNotification"),
      stopNotifications: hold("stopNotifications"),
      needsInstallForPush: vueRef(false),
      pushSupported: vueRef(true)
    })
  };
});
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { enterCredentials: hold("enterCredentials"), choosePace: hold("choosePace") } }));
const { botsApi } = await import("../../src/components/mercbot/botsApi.js");
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");
const { default: MercbotSettingsComputer } = await import("../../src/components/mercbot/MercbotSettingsComputer.vue");
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");
const { default: MercbotRequestPace } = await import("../../src/components/mercbot/MercbotRequestPace.vue");

afterEach(() => {
  held.calls = [];
});
const names = () => held.calls.map((call) => call.name);

describe("a recurring task's switch pressed twice", () => {
  it("pauses it once, and takes the next press once the answer came", async () => {
    // The row Settings → Recurring tasks draws for each task (MercbotRecurringTaskRow.vue), which sends its switch.
    const weather = (await botsApi.recurringTasks()).tasks[0];
    const page = bareMount(MercbotRecurringTaskRow, { task: weather, onFailure: () => {}, onNotify: () => {} });
    page.setup.toggle();
    page.setup.toggle();
    expect(names()).toEqual(["switchRoutine"]);
    held.calls[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await nextTurn();
    page.setup.toggle();
    expect(names()).toEqual(["switchRoutine", "switchRoutine"]);
    page.unmount();
  });
});

describe("Notifications' actions pressed twice", () => {
  async function opened() {
    const page = bareMount(MercbotSettingsNotifications, { onNotify: () => {} });
    await nextTurn();
    return page;
  }

  it("sends one test notification, and takes the next press once the answer came", async () => {
    const page = await opened();
    page.setup.test();
    page.setup.test();
    expect([names(), page.setup.testing]).toEqual([["testNotification"], true]);
    held.calls[0].resolve(true);
    await nextTurn();
    page.setup.test();
    expect([names(), page.setup.testing]).toEqual([["testNotification", "testNotification"], true]);
    page.unmount();
  });

  it("removes a device once, pressed twice", async () => {
    const page = await opened();
    const phone = page.setup.push.devices[1];
    page.setup.forget(phone);
    page.setup.forget(phone);
    expect([names(), page.setup.forgetting]).toEqual([["removePushDevice"], "d2"]);
    held.calls[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await nextTurn();
    expect(page.setup.forgetting).toBe("");
    page.unmount();
  });

  /** Notifications' HTML once read, after `drive` pressed what the person would, its call still held. */
  const drawn = async (drive) => (await rendered(MercbotSettingsNotifications, { onNotify: () => {} }, async (setup) => {
    await setup.load();
    drive(setup);
  })).html;

  it("says Sending… on its button while the test notification is sent", async () => {
    const html = await drawn((setup) => setup.test());
    expect([names(), buttonNamed(html, "Sending…") !== null, buttonNamed(html, "Send a test notification")]).toEqual([["testNotification"], true, null]);
  });

  it("says Removing… on the device's button while it's removed", async () => {
    const html = await drawn((setup) => setup.forget(setup.push.devices[1]));
    expect([names(), buttonNamed(html, "Removing…")?.["aria-label"], buttonNamed(html, "Remove")?.["aria-label"]]).toEqual([["removePushDevice"], "Remove Phone", "Remove This laptop"]);
  });
});

describe("Reset your chats' computers asked twice", () => {
  it("resets them once", async () => {
    const page = bareMount(MercbotSettingsComputer, { onNotify: () => {}, onFailure: () => {} });
    page.setup.reset();
    page.setup.reset();
    expect(names()).toEqual(["resetComputers"]);
    held.calls[0].resolve({ reset: 2 });
    await nextTurn();
    page.setup.reset();
    expect(names()).toEqual(["resetComputers", "resetComputers"]);
    page.unmount();
  });
});

describe("an app's credentials and request pace pressed twice", () => {
  const plugin = { id: "sedna", name: "Sedna", credentials: { help: "", fields: [{ id: "key", label: "Key" }] } };

  it("checks the credentials once, and takes the next press once the answer came", async () => {
    const page = bareMount(MercbotCredentialsForm, { plugin, account: { id: "4" }, onSaved: () => {} });
    page.setup.save();
    page.setup.save();
    expect(names()).toEqual(["enterCredentials"]);
    held.calls[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await nextTurn();
    page.setup.save();
    expect(names()).toEqual(["enterCredentials", "enterCredentials"]);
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
    await nextTurn();
    page.setup.choose(account, "normal");
    expect(held.calls.map((call) => call.args)).toEqual([["4", "fast"], ["4", "normal"]]);
    page.unmount();
  });
});
