import { computed } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The reminder's Turn on (MercbotNotifyNudge.vue) when notifications don't come on: an outcome Mercbot has words for
// (appInstall.js notificationsOutcome, the real one) is passed on as a failure saying them, a press that threw is passed
// on as it is, and either way the question isn't asked again this visit. The push route and this device's answer to
// Turn on are stand-ins.
const device = vi.hoisted(() => ({ allow: async () => "allowed" }));
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  accountApi: { push: async () => ({ enabled: true, publicKey: "", devices: [], settings: {} }) }
}));
vi.mock("../../src/components/mercbot/appInstall.js", async (importOriginal) => ({
  notificationsOutcome: (await importOriginal()).notificationsOutcome,
  useAppInstall: () => ({
    state: { framed: false },
    thisDeviceIn: async () => "",
    permission: async () => "default",
    allowNotifications: () => device.allow(),
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true)
  })
}));
const { default: MercbotNotifyNudge } = await import("../../src/components/mercbot/MercbotNotifyNudge.vue");

let page = null;
beforeEach(() => {
  vi.stubGlobal("window", { setInterval: () => 1, clearInterval: () => {} });
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});
afterEach(() => {
  page?.unmount();
  page = null;
});

/** Turn on pressed on the question: the failures passed on, and whether the question is put away for this visit. */
async function turnedOn() {
  const failures = [];
  page = bareMount(MercbotNotifyNudge, { onFailure: (error) => failures.push(error) });
  await vi.waitFor(() => expect(page.setup.push).not.toBeNull());
  const askedBefore = page.setup.nudge.ask;
  await page.setup.turnOn();
  return { askedBefore, failures, asked: page.setup.asked, nudge: page.setup.nudge };
}

describe("Turn on in the notifications reminder", () => {
  it("passes on an outcome Mercbot has words for as a failure saying them", async () => {
    device.allow = async () => "unavailable";
    const { failures } = await turnedOn();
    const words = "This browser's notification service didn't answer. Try again in a moment, or in another browser.";
    expect(failures.map((error) => [error.message, error.said])).toEqual([[words, words]]);
  });

  it("passes on a press that threw as it is", async () => {
    const thrown = new Error("The push service refused the subscription.");
    device.allow = async () => { throw thrown; };
    const { failures } = await turnedOn();
    expect(failures).toEqual([thrown]);
  });

  it("puts the question away for this visit even when notifications didn't come on", async () => {
    device.allow = async () => "unavailable";
    const { askedBefore, asked, nudge } = await turnedOn();
    expect([askedBefore, asked, nudge]).toEqual([true, true, { ask: false, bar: true, what: "turnOn" }]);
  });
});
