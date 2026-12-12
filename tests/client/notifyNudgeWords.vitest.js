import { computed } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The notifications reminder (MercbotNotifyNudge.vue) in a browser, not a phone app: a browser that was told no says
// only the browser can allow them again, with Show me how to unblock them; an iPhone or iPad not on the Home Screen is
// asked to get notifications on this device and told to add Mercbot there, Show me how opening the guide to it. The push
// route and this device are stand-ins that note which guide opened.
const device = vi.hoisted(() => ({ permission: "default", needsInstall: false, guides: [] }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  accountApi: { push: async () => ({ enabled: true, publicKey: "", devices: [], settings: {} }) }
}));
vi.mock("../../src/components/mercbot/appInstall.js", () => ({
  notificationsOutcome: () => "",
  useAppInstall: () => ({
    state: { framed: false },
    thisDeviceIn: async () => "",
    permission: async () => device.permission,
    needsInstallForPush: computed(() => device.needsInstall),
    pushSupported: computed(() => !device.needsInstall),
    openGuide: () => device.guides.push("Home Screen"),
    openUnblockGuide: () => device.guides.push("unblock")
  })
}));
const { default: MercbotNotifyNudge } = await import("../../src/components/mercbot/MercbotNotifyNudge.vue");

const visit = vi.hoisted(() => ({ asked: null }));
beforeEach(() => {
  Object.assign(device, { permission: "default", needsInstall: false, guides: [] });
  visit.asked = "1";
  vi.stubGlobal("sessionStorage", { getItem: () => visit.asked, setItem: () => {} });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

/** The reminder once the server and this device have answered, in a browser (no Capacitor): what it draws. */
const shown = () => renderedWithPresses(MercbotNotifyNudge, {}, { drive: (setup) => setup.look() });

describe("the notifications reminder in a browser", () => {
  it("says a browser that was told no is blocked, and that only the browser can allow them again", async () => {
    device.permission = "denied";
    const { setup } = await shown();
    expect([setup.nudge, setup.words]).toEqual([
      { ask: false, bar: true, what: "blocked" },
      "Notifications are blocked for Mercbot in this browser, so you won't know when someone messages you. Only the browser can allow them again."
    ]);
  });

  it("opens the guide to unblocking them from a blocked browser's Show me how", async () => {
    device.permission = "denied";
    const { drawn } = await shown();
    pressOf(drawn, "MercbotPill", "Show me how")();
    expect(device.guides).toEqual(["unblock"]);
  });

  it("tells an iPhone or iPad not on the Home Screen to add Mercbot there", async () => {
    device.needsInstall = true;
    const { setup } = await shown();
    expect([setup.nudge, setup.words]).toEqual([
      { ask: false, bar: true, what: "install" },
      "To get notifications on this iPhone or iPad, add Mercbot to your Home Screen and open it from there."
    ]);
  });

  it("opens the Home Screen guide once from an iPhone's Show me how", async () => {
    device.needsInstall = true;
    const { drawn } = await shown();
    pressOf(drawn, "MercbotPill", "Show me how")();
    expect(device.guides).toEqual(["Home Screen"]);
  });

  it("asks an iPhone or iPad not asked yet this visit to get notifications on this device", async () => {
    device.needsInstall = true;
    visit.asked = null;
    const { setup, html } = await shown();
    expect(setup.nudge).toEqual({ ask: true, bar: false, what: "install" });
    expect(/<h2[^>]*>([^<]*)<\/h2>/u.exec(html)?.[1]).toBe("Get notifications on this device");
  });
});
