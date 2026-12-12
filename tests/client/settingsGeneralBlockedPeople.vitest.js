import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → General's Blocked people (D-227) shows only once its read answers, in a home with someone to block: so it
// comes last, where its arrival moves nothing below it. Blocked people is a stand-in marking its place.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/extensions.js", () => ({ default: { aboutUpdates: null, generalActions: [] } }));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@/browser.js", () => ({ pageMediaDevices: async () => [], supportedTimeZones: () => ["Europe/Rome"] }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref } = await vi.importActual("vue");
  return { useHomes: () => ({ current: ref({ slug: "rossi", name: "Rossi home" }), manages: ref(true), load: async () => {} }) };
});
vi.mock("../../src/components/mercbot/MercbotHomeName.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotBlockedPeople.vue", async () => {
  const { h } = await vi.importActual("vue");
  return { default: { render: () => h("p", "BLOCKED-PEOPLE-HERE") } };
});
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { settings: async () => ({}) }
}));
const { default: MercbotSettingsGeneral } = await import("../../src/components/mercbot/MercbotSettingsGeneral.vue");

describe("Settings → General", () => {
  it("has Blocked people last, after every group whose place its arrival would move", async () => {
    const { html, text } = await rendered(MercbotSettingsGeneral);
    // The groups' headings and Blocked people, in the order they're drawn.
    const order = [...html.matchAll(/<p[^>]*class="mb-set-group"[^>]*>([^<]*)<\/p>|BLOCKED-PEOPLE-HERE/gu)].map(([found, heading]) => heading ?? found);
    expect(order).toEqual(["Account", "Appearance", "System", "Home", "Tone", "Bots", "BLOCKED-PEOPLE-HERE"]);
    expect(text.trimEnd().endsWith("BLOCKED-PEOPLE-HERE")).toBe(true);
  });
});
