import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// What is the person's own is on Your account, not in the home's Settings (src/placement.js, settingsSections.js):
// Notifications (D-133) is a section of Your account, after Profile, Your homes and Preferences, drawn by Mercbot's
// notification settings and saying what they did in the app's snackbar, as Settings did; the home's Settings window lists
// it no more, and its General leads to Your account by name. Notifications' screen is a stand-in here (its own states are
// notificationSettingsReads.vitest.js and the rest), as are the app's snackbar (shell-web's error runtime), the router and
// the account and homes routes General reads.
vi.mock("../../src/components/mercbot/MercbotSettingsNotifications.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { __esModule: true, default: defineComponent({ name: "MercbotSettingsNotifications", emits: ["notify", "failure"], render: () => h("p", { class: "notifications" }, "Notifications on this device") }) };
});
const went = vi.hoisted(() => []);
vi.mock("vue-router", async (original) => ({ ...(await original()), useRouter: () => ({ push: async (to) => { went.push(to); } }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { surface } = {}) => (surface ? `/${surface}${path === "/" ? "" : path}` : path) })
}));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => {
  const { ref } = await vi.importActual("vue");
  return { ...(await original()), useHomes: () => ({ current: ref(null), manages: ref(false), load: async () => {} }) };
});
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => ({
  ...(await original()),
  accountApi: { settings: async () => ({ data: { attributes: { profile: { email: "mia@example.com" } } } }) }
}));
vi.mock("../../src/browser.js", () => ({ pageMediaDevices: () => null, supportedTimeZones: () => ["Europe/Rome"] }));

const { default: getPlacements } = await import("../../src/placement.js");
const { MainClientProvider } = await import("../../packages/main/src/client/providers/MainClientProvider.js");
const { default: MercbotSettingsGeneral } = await import("../../src/components/mercbot/MercbotSettingsGeneral.vue");
const { default: extensions } = await import("../../src/components/mercbot/extensions.js");
const { listedSections } = await import("../../src/components/mercbot/settingsSections.js");

const registered = new Map();
MainClientProvider.setup({ components: { register: (id, component) => registered.set(id, component) } });

/** Your account's Notifications section as the page draws it, with what it said in the app's snackbar. */
async function notificationsSection() {
  const said = [];
  const snackbar = { report: ({ message, severity }) => { said.push([message, severity]); } };
  const placement = getPlacements().find((entry) => entry.props?.value === "notifications" && entry.owner === "account-settings");
  const page = await renderedWithPresses(registered.get(placement.componentToken), placement.props, {
    clientWidth: 1280,
    provide: { "jskit.shell-web.runtime.web-error.client": snackbar }
  });
  return { ...page, said };
}

describe("Your account's Notifications", () => {
  it("is a section of Your account, after Profile, Your homes and Preferences", () => {
    const sections = getPlacements().filter((entry) => entry.target === "settings.sections" && entry.owner === "account-settings");
    expect(sections.map((entry) => [entry.props.title, entry.surfaces])).toEqual([
      ["Profile", ["account"]],
      ["Your homes", ["account"]],
      ["Preferences", ["account"]],
      ["Notifications", ["account"]]
    ]);
  });

  it("is drawn by Mercbot's notification settings", async () => {
    const { html } = await notificationsSection();
    expect(html).toContain('<div class="mb-account-section"><p class="notifications">Notifications on this device</p></div>');
  });

  it("says what it did in the app's snackbar", async () => {
    const { drawn, said } = await notificationsSection();
    pressOf(drawn, "MercbotSettingsNotifications", undefined, "onNotify")("Notifications are on for this device");
    expect(said).toEqual([["Notifications are on for this device", "success"]]);
  });

  it("says what went wrong in the app's snackbar, in the server's words when it gave any", async () => {
    const { drawn, said } = await notificationsSection();
    const failed = pressOf(drawn, "MercbotSettingsNotifications", undefined, "onFailure");
    failed(Object.assign(new Error("That device was removed already."), { status: 409 }));
    failed(Object.assign(new Error("Bad gateway"), { status: 502 }));
    expect(said).toEqual([["That device was removed already.", "error"], ["That didn't work. Something went wrong on Mercbot's side. Try again.", "error"]]);
  });
});

describe("the home's Settings window", () => {
  it("lists no Notifications, which are the person's own", () => {
    expect(listedSections(extensions.settingsSections, new Set()).map((entry) => entry.title)).not.toContain("Notifications");
  });

  it("leads from General to Your account", async () => {
    went.length = 0;
    const { drawn } = await renderedWithPresses(MercbotSettingsGeneral, { displayName: "Mia Rossi", initials: "MR" }, { clientWidth: 1280 });
    await pressOf(drawn, "MercbotPill", "Your account")();
    expect(went).toEqual(["/account"]);
  });
});
