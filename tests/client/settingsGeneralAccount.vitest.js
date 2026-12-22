import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings → General's account email and microphone (MercbotSettingsGeneral.vue): Copy email puts the person's email on
// the clipboard and says so, a copy the browser refused is passed on as a failure; the Microphone list is the system
// default, then each microphone the browser lists, but its own "default" entry, one without a name called by its place.
// The account route is a stand-in; the browser's clipboard and devices (navigator) are stand-ins under browser.js. An
// account still on JSKIT's default time zone, UTC, takes the browser's once on each device (browserTimeZone.js, D-140):
// the account's preferences route is a stand-in that keeps what it's sent.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref } = await vi.importActual("vue");
  return { useHomes: () => ({ current: ref(null), manages: ref(false), load: async () => {} }) };
});
vi.mock("../../src/components/mercbot/MercbotSettingsNotifications.vue", () => ({ default: { render: () => null } }));
const account = vi.hoisted(() => ({ timeZone: "UTC", sent: [] }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: {
    settings: async () => ({ data: { attributes: { profile: { email: "ana@example.com" }, preferences: { timeZone: account.timeZone } } } }),
    async setTimeZone(timeZone) {
      account.sent.push(timeZone);
      account.timeZone = timeZone;
    }
  }
}));
const { default: MercbotSettingsGeneral } = await import("../../src/components/mercbot/MercbotSettingsGeneral.vue");
const { takeBrowserTimeZone } = await import("../../src/components/mercbot/browserTimeZone.js");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");

const browser = { written: [], copy: async (text) => { browser.written.push(text); }, devices: [] };
beforeEach(() => {
  Object.assign(browser, { written: [], copy: async (text) => { browser.written.push(text); }, devices: [] });
  vi.stubGlobal("navigator", {
    clipboard: { writeText: (text) => browser.copy(text) },
    mediaDevices: { enumerateDevices: async () => browser.devices }
  });
});

/** Settings → General once the account and the browser's devices have answered, with what it told the shell. */
async function general() {
  const told = { notify: [], failure: [] };
  const page = bareMount(MercbotSettingsGeneral, { onNotify: (text) => told.notify.push(text), onFailure: (error) => told.failure.push(error) });
  await nextTurn();
  return { page, told };
}

describe("Settings → General's Copy email", () => {
  it("puts the person's email on the clipboard and says so", async () => {
    const { page, told } = await general();
    await page.setup.copyEmail();
    expect([browser.written, told]).toEqual([["ana@example.com"], { notify: ["Email copied"], failure: [] }]);
    page.unmount();
  });

  it("passes on a copy the browser refused as a failure", async () => {
    const refused = new Error("NotAllowedError");
    browser.copy = async () => { throw refused; };
    const { page, told } = await general();
    await page.setup.copyEmail();
    expect(told).toEqual({ notify: [], failure: [refused] });
    page.unmount();
  });
});

describe("Settings → General's Microphone list", () => {
  it("is the system default, then each microphone but the browser's own default, an unnamed one by its place", async () => {
    browser.devices = [
      { kind: "audioinput", deviceId: "default", label: "Default - Desk mic" },
      { kind: "audioinput", deviceId: "desk", label: "Desk mic" },
      { kind: "videoinput", deviceId: "camera", label: "Camera" },
      { kind: "audioinput", deviceId: "headset", label: "" },
      { kind: "audioinput", deviceId: "", label: "" }
    ];
    const { page } = await general();
    expect(page.setup.microphones).toEqual([
      { value: "", label: "System default" },
      { value: "desk", label: "Desk mic" },
      { value: "headset", label: "Microphone 2" }
    ]);
    page.unmount();
  });

  it("is the system default alone where the browser lists no devices", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
    const { page } = await general();
    expect(page.setup.microphones).toEqual([{ value: "", label: "System default" }]);
    page.unmount();
  });
});

describe("an account still on the default time zone", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    shellPreferences.accountZoneChecked = false;
    Object.assign(account, { timeZone: "UTC", sent: [] });
  });

  it("takes a Perth browser's zone, once on this device", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Australia/Perth" });
    await takeBrowserTimeZone();
    account.timeZone = "UTC";
    await takeBrowserTimeZone();
    expect(account.sent).toEqual(["Australia/Perth"]);
  });
});

describe("Settings → General's way of using Mercbot", () => {
  it("offers Amazing! and Classic, as this device's choice, first under Appearance", async () => {
    const { renderedWithPresses, pressOf } = await import("./ssrPresses.js");
    const { drawn } = await renderedWithPresses(MercbotSettingsGeneral, {});
    const selects = drawn.filter((each) => each.name === "MercbotSettingsSelect");
    pressOf(drawn, "MercbotSettingsSelect", "How you use Mercbot", "onUpdate:modelValue")("classic");
    expect([selects[0].props.label, selects[0].props.options.map((option) => option.label), shellPreferences.mode]).toEqual([
      "How you use Mercbot", ["Amazing!", "Classic"], "classic"
    ]);
  });
});
