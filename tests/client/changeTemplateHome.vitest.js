import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Change template (D-98) lists the home's own templates before Mercbot's library. A read of the home's templates that
// fails says so, with Try again, instead of quietly showing the library alone; Try again reads them again. The bot
// routes are stand-ins, and the dialog's parts with screens of their own render nothing.
const server = vi.hoisted(() => ({ fails: 0, reads: 0, changeFails: null }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: async () => {
      server.reads += 1;
      if (server.fails > 0) {
        server.fails -= 1;
        throw new Error("Request failed with status 503.");
      }
      return { templates: [{ id: "4", tag: "Dinner rota", description: "Who cooks which dinners.", usedBy: 2 }] };
    },
    homeTemplate: async () => ({ id: "4", tag: "Dinner rota", description: "Who cooks which dinners.", usedBy: 2, instructions: "Plan dinners." }),
    changeTemplate: async () => { throw server.changeFails; }
  }
}));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ width: ref(1200) }) };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => none);
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: {} }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);

const { default: MercbotChangeTemplateDialog } = await import("../../src/components/mercbot/MercbotChangeTemplateDialog.vue");

describe("Change template's home templates", () => {
  it("says the home's templates couldn't load, and lists them after Try again", async () => {
    server.fails = 1;
    server.reads = 0;
    const dialog = bareMount(MercbotChangeTemplateDialog, { modelValue: true, bot: { id: "7", name: "Chef", template: null } });
    await nextTurn();
    expect([dialog.setup.homeFailed, dialog.setup.home]).toEqual(["Your home's templates couldn't load.", []]);
    await dialog.setup.loadHome();
    expect([server.reads, dialog.setup.homeFailed, dialog.setup.homeTags]).toEqual([2, "", ["Dinner rota"]]);
    dialog.unmount();
  });
});

// Change template refused or failed on the way: a refusal says the server's own sentence beside the action, and a failure
// on the way says it didn't work in Mercbot's words, never the browser's.
describe("Change template's Change", () => {
  async function changed(failure) {
    server.changeFails = failure;
    const dialog = bareMount(MercbotChangeTemplateDialog, { modelValue: true, bot: { id: "7", name: "Chef", template: null } });
    await nextTurn();
    await dialog.setup.pick({ home: "4" });
    await dialog.setup.change();
    const said = dialog.setup.problem;
    dialog.unmount();
    return said;
  }

  it("says the server's refusal", async () => {
    expect(await changed(Object.assign(new Error("Only the home's owners and admins can change a bot's template."), { status: 403, code: "bots_template_forbidden" })))
      .toBe("Only the home's owners and admins can change a bot's template.");
  });

  it("says it didn't work when the request failed on the way", async () => {
    expect(await changed(Object.assign(new Error("Failed to fetch"), { status: 0 }))).toBe("That didn't work. Couldn't reach Mercbot. Check your connection and try again.");
  });
});

