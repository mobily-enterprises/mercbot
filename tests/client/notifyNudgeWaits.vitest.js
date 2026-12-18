import { computed, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifyNudge } from "../../src/components/mercbot/notifyNudge.js";
import { MERCBOT_CHAT_KEY, createKeyHolds } from "../../src/components/mercbot/shellChat.js";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The notifications question (MercbotNotifyNudge.vue) on a first open, one window at a time: it waits while a part of
// the shell holds the page with its dialog (the shell's own holds, createKeyHolds, as MercbotShell provides them), and
// tells the apps tour to wait (notifyNudge.asking) while it shows, or may still as this device is looked at. The push
// route and this device are stand-ins; the route answers when the test says.
const server = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  accountApi: { push: () => new Promise((resolve) => { server.answer = resolve; }) }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: () => "",
  useAppInstall: () => ({
    state: { framed: false },
    thisDeviceIn: async () => "",
    permission: async () => "default",
    needsInstallForPush: computed(() => false),
    pushSupported: computed(() => true)
  })
}));
const { default: MercbotNotifyNudge } = await import("../../src/components/mercbot/MercbotNotifyNudge.vue");

const PUSH_ON = { enabled: true, publicKey: "", devices: [], settings: {} };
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
  vi.unstubAllGlobals();
});

/** The question in a shell whose parts hold the page through `keyHolds`, the push route not answered yet. */
function opened(keyHolds = createKeyHolds()) {
  page = bareMountChild(MercbotNotifyNudge, () => ({}), { [MERCBOT_CHAT_KEY]: { held: keyHolds.held } });
  return { keyHolds, asks: () => page.state().nudge.ask };
}

describe("the notifications question on a first open", () => {
  it("waits while a part of the shell holds the page with its dialog, and asks once it closes", async () => {
    const keyHolds = createKeyHolds();
    const dialog = ref(true);
    keyHolds.hold(() => dialog.value);
    const { asks } = opened(keyHolds);
    server.answer(PUSH_ON);
    await promiseSteps();
    expect(asks()).toBe(false);
    dialog.value = false;
    expect(asks()).toBe(true);
  });

  it("goes as a part that comes later holds the page with its dialog", async () => {
    const { keyHolds, asks } = opened();
    server.answer(PUSH_ON);
    await promiseSteps();
    expect(asks()).toBe(true);
    const release = keyHolds.hold(() => true);
    expect(asks()).toBe(false);
    release();
    expect(asks()).toBe(true);
  });

  it("has the apps tour wait while this device is looked at and while it asks, and not once it's put away", async () => {
    opened();
    expect(notifyNudge.asking).toBe(true);
    server.answer(PUSH_ON);
    await promiseSteps();
    expect(notifyNudge.asking).toBe(true);
    page.state().notNow();
    expect(notifyNudge.asking).toBe(false);
  });

  it("has the apps tour wait while this device is looked at, and not once there's nothing to ask", async () => {
    opened();
    expect(notifyNudge.asking).toBe(true);
    server.answer({ ...PUSH_ON, enabled: false });
    await promiseSteps();
    expect(notifyNudge.asking).toBe(false);
  });
});
