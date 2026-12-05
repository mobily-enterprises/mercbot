import { computed } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The question and the bar while notifications are off (MercbotNotifyNudge.vue) inside a phone app, whose web view has no
// browser Notification: they follow the phone's own answer (appInstall.js permission). A phone that was told no is
// blocked, its bar saying only the phone's Settings allow them again, with Show me how; one not asked yet is asked.
// The push routes and this device's notifications are stand-ins.
const phone = vi.hoisted(() => ({ permission: "default" }));
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  accountApi: { push: async () => ({ enabled: true, publicKey: "", devices: [], settings: {} }) }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: () => "",
  useAppInstall: () => ({
    state: { framed: false },
    thisDeviceIn: async () => "",
    permission: async () => phone.permission,
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true),
    openUnblockGuide: () => {}
  })
}));
const { default: MercbotNotifyNudge } = await import("../../src/components/mercbot/MercbotNotifyNudge.vue");

let page = null;
beforeEach(() => {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  vi.stubGlobal("window", { setInterval: () => 1, clearInterval: () => {} });
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("sessionStorage", { getItem: () => "1", setItem: () => {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});
afterEach(() => {
  page?.unmount();
  page = null;
  vi.unstubAllGlobals();
});

/** The nudge once the server and the phone have answered: what it shows and says. */
async function nudgeShown() {
  page = bareMount(MercbotNotifyNudge);
  await vi.waitFor(() => expect(page.setup.push).not.toBeNull());
  return { nudge: page.setup.nudge, words: page.setup.words };
}

describe("the notifications reminder in a phone app", () => {
  it("says a phone that was told no is blocked, and that only its Settings allow them again", async () => {
    phone.permission = "denied";
    expect(await nudgeShown()).toEqual({
      nudge: { ask: false, bar: true, what: "blocked" },
      words: "Notifications are blocked for Mercbot on this phone, so you won't know when someone messages you. Only the phone's Settings can allow them again."
    });
  });

  it("offers Turn on while the phone hasn't been asked", async () => {
    phone.permission = "default";
    expect((await nudgeShown()).nudge).toEqual({ ask: false, bar: true, what: "turnOn" });
  });
});
