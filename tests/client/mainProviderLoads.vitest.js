import { describe, expect, it, vi } from "vitest";

// What every page's first load brings through Mercbot's client provider (packages/main): every page starts it, so it
// imports only the shell's menu links; Your account's sections load with the account pages that show them: Profile and
// Preferences, and Your homes and Notifications, drawn as Settings' sections are (MercbotAccountSection.vue). Each section
// is a stand-in that notes when it's loaded.
const loaded = vi.hoisted(() => []);
const section = (name) => ({ __esModule: true, default: (loaded.push(name), { name, render: () => null }) });
vi.mock("../../src/components/account/settings/AccountSettingsProfileSection.vue", () => section("profile"));
vi.mock("../../src/components/account/settings/AccountSettingsPreferencesSection.vue", () => section("preferences"));
vi.mock("../../src/components/account/MercbotAccountHomes.vue", () => section("homes"));
vi.mock("../../src/components/mercbot/MercbotSettingsNotifications.vue", () => section("notifications"));
vi.mock("../../src/components/account/MercbotAccountSection.vue", () => section("account-section"));
const { MainClientProvider } = await import("../../packages/main/src/client/providers/MainClientProvider.js");

const TOKENS = ["profile", "preferences", "homes", "notifications"].map((name) => `local.main.account-settings.section.${name}`);

describe("Mercbot's client provider", () => {
  it("loads none of the 4 account settings sections as every page starts it", () => {
    const registered = new Map();
    MainClientProvider.setup({ components: { register: (id, component) => registered.set(id, component) } });
    expect([[...registered.keys()].filter((id) => id.startsWith("local.main.account-settings.")), loaded]).toEqual([TOKENS, []]);
  });

  it("loads Profile and Preferences once their page shows them", async () => {
    const registered = new Map();
    MainClientProvider.setup({ components: { register: (id, component) => registered.set(id, component) } });
    for (const token of TOKENS.slice(0, 2)) await registered.get(token).__asyncLoader();
    expect(loaded).toEqual(["profile", "preferences"]);
  });
});
