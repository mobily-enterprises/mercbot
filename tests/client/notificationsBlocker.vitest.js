import { computed } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Settings → Notifications' first row in a browser (MercbotSettingsNotifications.vue), when this device can't have
// notifications: why, in the person's words, and what can be done there. A copy whose server sends none, and a browser
// that shows none, say so with nothing to press; an iPhone or iPad not on the Home Screen says to put it there, with Show
// me how opening that guide; a browser that was told no says only the browser can allow them again, with Show me how
// opening the guide to unblocking them. None offers the switch. The push route and this device are stand-ins that note
// which guide opened.
const device = vi.hoisted(() => ({ enabled: true, needsInstall: false, supported: true, permission: "default", guides: [] }));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  saidByServer: (_error, words) => words,
  accountApi: {
    push: async () => ({ enabled: device.enabled, publicKey: "", devices: [], settings: { showText: true, quietFrom: null, quietTo: null } })
  }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: () => "",
  useAppInstall: () => ({
    thisDeviceIn: async () => "",
    permission: async () => device.permission,
    needsInstallForPush: computed(() => device.needsInstall),
    pushSupported: computed(() => device.supported),
    openGuide: () => device.guides.push("Home Screen"),
    openUnblockGuide: () => device.guides.push("unblock")
  })
}));
vi.mock("../../src/components/mercbot/notifyNudge.js", () => ({ notifyNudge: { noReminders: false }, notificationsChanged: () => {}, setNoReminders: () => {} }));
const { default: MercbotSettingsNotifications } = await import("../../src/components/mercbot/MercbotSettingsNotifications.vue");

beforeEach(() => {
  Object.assign(device, { enabled: true, needsInstall: false, supported: true, permission: "default", guides: [] });
});

/** The first row once the server and this device have answered, in a browser: why, and the controls it offers. */
async function firstRow() {
  const { setup, drawn } = await renderedWithPresses(MercbotSettingsNotifications, {}, { drive: (state) => state.load() });
  const controls = drawn.filter((each) => (each.name === "MercbotPill" && each.words === "Show me how") || (each.name === "MercbotSwitch" && each.props.label === "Notifications on this device"))
    .map((each) => (each.name === "MercbotSwitch" ? "switch" : each.words));
  return { blocker: setup.blocker, controls, drawn };
}

describe("Notifications on this device, when it can't have them", () => {
  it("says a copy whose server sends none isn't set up, with nothing to press", async () => {
    device.enabled = false;
    const { blocker, controls } = await firstRow();
    expect([blocker, controls]).toEqual(["Notifications aren't set up on this copy of Mercbot.", []]);
  });

  it("says an iPhone or iPad needs Mercbot on its Home Screen, with Show me how", async () => {
    device.needsInstall = true;
    device.supported = false;
    const { blocker, controls } = await firstRow();
    expect([blocker, controls]).toEqual(["On an iPhone or iPad, notifications work once Mercbot is on your Home Screen.", ["Show me how"]]);
  });

  it("opens the Home Screen guide from an iPhone's Show me how", async () => {
    device.needsInstall = true;
    device.supported = false;
    pressOf((await firstRow()).drawn, "MercbotPill", "Show me how")();
    expect(device.guides).toEqual(["Home Screen"]);
  });

  it("says a browser that shows none doesn't, with nothing to press", async () => {
    device.supported = false;
    const { blocker, controls } = await firstRow();
    expect([blocker, controls]).toEqual(["This browser doesn't show notifications.", []]);
  });

  it("says a browser that was told no is blocked, and that only the browser can allow them again, with Show me how", async () => {
    device.permission = "denied";
    const { blocker, controls } = await firstRow();
    expect([blocker, controls]).toEqual(["Notifications are blocked for Mercbot in this browser. Only the browser can allow them again.", ["Show me how"]]);
  });

  it("opens the unblocking guide from a blocked browser's Show me how", async () => {
    device.permission = "denied";
    pressOf((await firstRow()).drawn, "MercbotPill", "Show me how")();
    expect(device.guides).toEqual(["unblock"]);
  });

  it("offers the switch, and no reason, to a browser that can have them", async () => {
    const { blocker, controls } = await firstRow();
    expect([blocker, controls]).toEqual(["", ["switch"]]);
  });
});
