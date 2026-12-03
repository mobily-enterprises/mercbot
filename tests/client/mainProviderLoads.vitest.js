import { describe, expect, it, vi } from "vitest";

// What every page's first load brings through Mercbot's client provider (packages/main): every page starts it, so it
// imports only the shell's menu links; the account settings sections load with the account pages that show them. Each
// section is a stand-in that notes when it's loaded.
const loaded = vi.hoisted(() => []);
const section = (name) => ({ __esModule: true, default: (loaded.push(name), { name, render: () => null }) });
vi.mock("../../src/components/account/settings/AccountSettingsProfileSection.vue", () => section("profile"));
vi.mock("../../src/components/account/settings/AccountSettingsPreferencesSection.vue", () => section("preferences"));
vi.mock("../../src/components/account/settings/AccountSettingsBotsSection.vue", () => section("bots"));
vi.mock("../../src/components/account/settings/AccountSettingsUsageSection.vue", () => section("usage"));
const { MainClientProvider } = await import("../../packages/main/src/client/providers/MainClientProvider.js");

describe("Mercbot's client provider", () => {
  it("loads none of the 4 account settings sections as every page starts it, and each once its page shows it", async () => {
    const registered = new Map();
    MainClientProvider.setup({ components: { register: (id, component) => registered.set(id, component) } });
    expect(loaded).toEqual([]);
    const sections = ["profile", "preferences", "bots", "usage"];
    for (const name of sections) {
      const component = registered.get(`local.main.account-settings.section.${name}`);
      expect((await component.__asyncLoader()).name).toBe(name);
    }
    expect(loaded).toEqual(sections);
  });
});
