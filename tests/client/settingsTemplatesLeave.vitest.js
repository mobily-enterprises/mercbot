import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings → Templates (D-98): closing a home template's editor, and a Delete the server refuses. A changed draft asks
// "Leave without saving?" before it goes; an unchanged one closes at once; nothing closes while Save is under way. A
// refused Delete is passed on and the list read again, so it shows what the server has. The draft screen the section
// holds (its template ref, which a bare mount doesn't draw) is a stand-in saying whether it was changed, as the real one
// exposes (MercbotTemplateDraft's `dirty`); the template routes are stand-ins noting each read.
const server = vi.hoisted(() => ({ reads: 0, deleteError: null }));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: ref(1400) }) }));
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: async () => {
      server.reads += 1;
      return { templates: [{ id: "4", tag: "dinners", description: "Plans dinners", usedBy: 0 }], canManage: true };
    },
    deleteHomeTemplate: async () => {
      if (server.deleteError) throw server.deleteError;
    }
  }
}));
const { default: MercbotSettingsTemplates } = await import("../../src/components/mercbot/MercbotSettingsTemplates.vue");

const DINNERS = { id: "4", tag: "dinners", usedBy: 0, updatedAt: "2026-12-01T10:00:00.000Z" };

/** Settings → Templates, read, with the editor open on dinners and its draft changed or not. */
async function editing(changed) {
  const page = bareMount(MercbotSettingsTemplates);
  await nextTurn();
  page.setup.editing = DINNERS;
  page.setup.draftScreen = { dirty: changed };
  return page;
}

describe("closing a home template's editor", () => {
  it("with changes asks Leave without saving?, keeping the editor open", async () => {
    const page = await editing(true);
    page.setup.closeEditor();
    expect([page.setup.leaving, page.setup.editing]).toEqual([true, DINNERS]);
    page.unmount();
  });

  it("with no changes closes it at once, asking nothing", async () => {
    const page = await editing(false);
    page.setup.closeEditor();
    expect([page.setup.leaving, page.setup.editing]).toEqual([false, null]);
    page.unmount();
  });

  it("while it saves does nothing", async () => {
    const page = await editing(false);
    page.setup.saving = true;
    page.setup.closeEditor();
    expect([page.setup.leaving, page.setup.editing]).toEqual([false, DINNERS]);
    page.unmount();
  });
});

describe("a home template's Delete the server refuses", () => {
  it("is passed on, and the home's templates are read again", async () => {
    const refusal = Object.assign(new Error("A bot uses this template now: change its template first."), { status: 409 });
    server.deleteError = refusal;
    const failures = [];
    const page = bareMount(MercbotSettingsTemplates, { onFailure: (error) => failures.push(error) });
    await nextTurn();
    const before = server.reads;
    page.setup.removing = page.setup.list[0];
    await page.setup.remove();
    server.deleteError = null;
    expect([failures, server.reads - before, page.setup.list.map((entry) => entry.tag)]).toEqual([[refusal], 1, ["dinners"]]);
    page.unmount();
  });
});
