import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Templates (D-98): Save on a home template's draft screen. The template routes are stand-ins; a save
// answers what the test sets.
const saving = vi.hoisted(() => ({ error: null }));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: ref(1400) }) }));
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: async () => ({ templates: [{ id: "4", tag: "Chef", description: "Cooks", usedBy: 2 }], canManage: true }),
    editHomeTemplate: async () => {
      throw saving.error;
    }
  }
}));
const { default: MercbotSettingsTemplates } = await import("../../src/components/mercbot/MercbotSettingsTemplates.vue");

async function saveFailing(error) {
  saving.error = error;
  const page = bareMount(MercbotSettingsTemplates);
  page.setup.editing = { id: "4", tag: "Chef", usedBy: 2, updatedAt: "2026-12-01T10:00:00.000Z" };
  page.setup.pending = { tag: "Chef", description: "Cooks dinner" };
  await page.setup.save();
  const said = page.setup.saveError;
  page.unmount();
  return said;
}

describe("saving a home template", () => {
  it("that fails on the way says so in a plain sentence, not the browser's words", async () => {
    expect(await saveFailing(new TypeError("Failed to fetch"))).toBe("The template didn't save. Try again.");
  });

  it("that fails on the server says so in a plain sentence, not the server's hidden failure", async () => {
    expect(await saveFailing(Object.assign(new Error("Internal server error."), { status: 500 }))).toBe("The template didn't save. Try again.");
  });

  it("that the server refuses says the server's own words", async () => {
    const refused = Object.assign(new Error("Someone changed this template while you were editing it. Open it again."), { status: 409 });
    expect(await saveFailing(refused)).toBe("Someone changed this template while you were editing it. Open it again.");
  });
});
