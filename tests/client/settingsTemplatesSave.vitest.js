import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Settings → Templates (D-98): Save on a home template's draft screen. The template routes are stand-ins; a save
// fails as the test sets, else answers the template saved.
const saving = vi.hoisted(() => ({ error: null }));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: ref(1400) }) }));
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: async () => ({ templates: [{ id: "4", tag: "Chef", description: "Cooks", usedBy: 2 }], canManage: true }),
    editHomeTemplate: async (id, draft) => {
      if (saving.error) throw saving.error;
      return { template: { id, tag: draft.tag, usedBy: 0 } };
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
    expect(await saveFailing(Object.assign(new Error("Internal server error."), { status: 500 }))).toBe("The template didn't save. Something went wrong on Mercbot's side. Try again.");
  });

  it("that the server refuses says the server's own words", async () => {
    const refused = Object.assign(new Error("Someone changed this template while you were editing it. Open it again."), { status: 409 });
    expect(await saveFailing(refused)).toBe("Someone changed this template while you were editing it. Open it again.");
  });
});

// Save asks first only when the change reaches bots ("Changes reach 2 bots from their next reply."): a template no bot
// uses saves at once, with nothing to agree to (User experience pass).
describe("saving a home template no bot uses", () => {
  it("saves at once, without asking", async () => {
    saving.error = null;
    const told = [];
    const page = bareMount(MercbotSettingsTemplates, { onNotify: (words) => told.push(words) });
    page.setup.editing = { id: "4", tag: "Chef", usedBy: 0, updatedAt: "2026-12-01T10:00:00.000Z" };
    await page.setup.askToSave({ tag: "Chef", description: "Cooks dinner" });
    expect([page.setup.warning, page.setup.editing, told]).toEqual([false, null, ["Saved Chef."]]);
    page.unmount();
  });

  it("that a bot uses asks first, naming how many it reaches", async () => {
    const page = bareMount(MercbotSettingsTemplates);
    page.setup.editing = { id: "4", tag: "Chef", usedBy: 2, updatedAt: "2026-12-01T10:00:00.000Z" };
    await page.setup.askToSave({ tag: "Chef", description: "Cooks dinner" });
    expect([page.setup.warning, page.setup.asked.saving, page.setup.reach(page.setup.asked.usedBy)]).toEqual([true, "Chef", "Changes reach 2 bots from their next reply."]);
    page.unmount();
  });
});
