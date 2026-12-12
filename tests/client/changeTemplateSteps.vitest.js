import { beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, rendered } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Change template's steps (D-98): leaving a new template not yet saved asks first; Escape on a chosen template goes back
// to the picker rather than closing the dialog; the confirm step says when the template is already the bot's, says a
// template that couldn't be read with Try again, and shows only the template last chosen; and a refused Save and use says
// the template's problems or the server's words, folding the bot's additions in only when drafted from the bot. The bot
// routes are stand-ins (`reads` the templates read, `sent` each change sent, `held` reads answered when the test says);
// the dialog's parts with screens of their own render what the test reads of them.
const server = vi.hoisted(() => ({ reads: [], sent: [], held: null, readFails: 0, changeFails: null }));
const TEMPLATES = vi.hoisted(() => ({
  4: { id: "4", tag: "Dinner rota", description: "Who cooks which dinners.", usedBy: 2, instructions: "Plan dinners." },
  5: { id: "5", tag: "Shopping", description: "The weekly shop.", usedBy: 1, instructions: "Keep the list." }
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: async () => ({ templates: Object.values(TEMPLATES) }),
    homeTemplate: (id) => {
      server.reads.push(id);
      if (server.held) return new Promise((resolve) => { server.held[id] = () => resolve(TEMPLATES[id]); });
      if (server.readFails > 0) {
        server.readFails -= 1;
        return Promise.reject(new Error("Request failed with status 503."));
      }
      return Promise.resolve(TEMPLATES[id]);
    },
    changeTemplate: async (botId, choice) => {
      server.sent.push([botId, choice]);
      if (server.changeFails) throw server.changeFails;
      return { bot: { id: botId } };
    }
  }
}));
vi.mock("vuetify", async (importOriginal) => {
  const { ref } = await import("vue");
  return { ...(await importOriginal()), useDisplay: () => ({ width: ref(1200) }) };
});
// The dialogs render their content in place, as they do once open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => none);
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: {} }));
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
// The question, saying its title while it's asked; and the draft screen, saying what the dialog gives it to show.
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      props: { modelValue: Boolean, title: { type: String, default: "" } },
      setup: (props) => () => h("div", { class: "question" }, props.modelValue ? props.title : "")
    })
  };
});
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      props: { saveError: { type: String, default: "" }, saveProblems: { type: Array, default: () => [] } },
      setup: (props) => () => h("div", { class: "draft" }, `${props.saveError} | ${JSON.stringify(props.saveProblems)}`)
    })
  };
});

const { default: MercbotChangeTemplateDialog } = await import("../../src/components/mercbot/MercbotChangeTemplateDialog.vue");

const CHEF = { id: "7", name: "Chef", template: null };
beforeEach(() => Object.assign(server, { reads: [], sent: [], held: null, readFails: 0, changeFails: null }));

/** The dialog open for `bot`, rendered once `drive` has done what the person would; what it asked its page to do. */
async function dialog(drive, bot = CHEF) {
  const closes = [];
  const shown = await rendered(MercbotChangeTemplateDialog, { modelValue: true, bot, "onUpdate:modelValue": (value) => closes.push(value) }, drive);
  return { ...shown, closes, question: /<div class="question"[^>]*>([^<]*)<\/div>/u.exec(shown.html)?.[1] ?? null };
}

/** Leave pressed on the question, as the confirmation does it: what leaving does, then the question closes. */
const agree = (setup) => {
  setup.leaving();
  setup.asking = false;
};

/** A new template being drafted, its draft screen saying it has changes (`dirty`) or not. */
const drafting = (setup, dirty = true) => {
  setup.startDraft("new");
  setup.draftScreen = { dirty };
};

describe("leaving a new template not yet saved", () => {
  it("All templates asks Leave the new template? and stays on the draft", async () => {
    const { setup, question } = await dialog((setup) => {
      drafting(setup);
      setup.toPicker();
    });
    expect([question, setup.drafting]).toEqual(["Leave the new template?", "new"]);
  });

  it("goes back to the picker once leaving is agreed", async () => {
    const { setup, question } = await dialog((setup) => {
      drafting(setup);
      setup.toPicker();
      agree(setup);
    });
    expect([question, setup.drafting, setup.chosen]).toEqual(["", "", null]);
  });

  it("goes back to the picker at once from a draft with no changes", async () => {
    const { setup, question } = await dialog((setup) => {
      drafting(setup, false);
      setup.toPicker();
    });
    expect([question, setup.drafting]).toEqual(["", ""]);
  });

  it("closing asks first, and closes only once leaving is agreed", async () => {
    let asked = null;
    const { closes } = await dialog((setup) => {
      drafting(setup);
      setup.close();
      asked = [setup.asking, setup.drafting];
      agree(setup);
    });
    expect([asked, closes]).toEqual([[true, "new"], [false]]);
  });

  it("Escape on a chosen template goes back to the picker, keeping the dialog open", async () => {
    const escape = { key: "Escape", calls: [], preventDefault() { this.calls.push("preventDefault"); }, stopPropagation() { this.calls.push("stopPropagation"); } };
    const { setup, closes } = await dialog(async (setup) => {
      await setup.pick({ home: "4" });
      setup.onKeydown(escape);
    });
    expect([setup.chosen, closes, escape.calls]).toEqual([null, [], ["preventDefault", "stopPropagation"]]);
  });
});

describe("Change template's confirm step", () => {
  it("says the template is already the bot's, and Change template can't be pressed", async () => {
    const { text, html } = await dialog((setup) => setup.pick({ home: "4" }), { ...CHEF, template: { source: "home", tag: "Dinner rota" } });
    expect(text.includes("This is Chef's template now.")).toBe(true);
    expect("disabled" in buttonNamed(html, "Change template")).toBe(true);
  });

  it("lets Change template be pressed for a template that isn't the bot's", async () => {
    const { text, html } = await dialog((setup) => setup.pick({ home: "4" }), { ...CHEF, template: { source: "home", tag: "Shopping" } });
    expect(text.includes("This is Chef's template now.")).toBe(false);
    expect("disabled" in buttonNamed(html, "Change template")).toBe(false);
  });

  it("says a template that couldn't be read, with Try again", async () => {
    server.readFails = 1;
    const { text } = await dialog((setup) => setup.pick({ home: "4" }));
    expect(text).toBe("Change Chef's template Nothing that fits? Start from this bot Make a new template All templates That template couldn't be loaded. Try again Back Change template");
  });

  it("reads the template again when Try again is pressed, and shows it", async () => {
    server.readFails = 1;
    const shown = await renderedWithPresses(MercbotChangeTemplateDialog, { modelValue: true, bot: CHEF }, { drive: (setup) => setup.pick({ home: "4" }) });
    await pressOf(shown.drawn, "MercbotPill", "Try again")();
    expect([server.reads, shown.setup.loadFailed, shown.setup.detail?.tag]).toEqual([["4", "4"], false, "Dinner rota"]);
  });

  it("shows the template chosen last when an earlier choice's answer comes after it", async () => {
    server.held = {};
    const { setup } = await dialog(async (setup) => {
      const first = setup.pick({ home: "4" });
      const second = setup.pick({ home: "5" });
      server.held[5]();
      await second;
      server.held[4]();
      await first;
    });
    expect([server.reads, setup.detail.tag]).toEqual([["4", "5"], "Shopping"]);
  });
});

describe("a refused Save and use", () => {
  const DRAFT = { tag: "Dinner rota", instructions: "Plan dinners." };

  it("asks for the template's problems to be put right, and gives them to the draft screen", async () => {
    const problems = [{ field: "tag", message: "A home template already has that name." }];
    server.changeFails = Object.assign(new Error("The template has problems."), { status: 422, params: { problems } });
    const { setup, html } = await dialog(async (setup) => {
      setup.startDraft("new");
      await setup.saveDraft({ draft: DRAFT, foldAdditions: false });
    });
    expect(setup.problem).toBe("Put the template's problems right, then save it again.");
    expect(/<div class="draft[^"]*"[^>]*>([^<]*)<\/div>/u.exec(html)?.[1]).toBe(
      `Put the template's problems right, then save it again. | ${JSON.stringify(problems)}`
    );
  });

  it("says the server's words when it refused with no problems to put right", async () => {
    server.changeFails = Object.assign(new Error("Only the home's owners and admins can change a bot's template."), { status: 403 });
    const { setup } = await dialog(async (setup) => {
      setup.startDraft("new");
      await setup.saveDraft({ draft: DRAFT, foldAdditions: false });
    });
    expect([setup.problem, setup.saveProblems]).toEqual(["Only the home's owners and admins can change a bot's template.", []]);
  });

  it("never folds the bot's additions into a template made new", async () => {
    await dialog(async (setup) => {
      setup.startDraft("new");
      await setup.saveDraft({ draft: DRAFT, foldAdditions: true });
    });
    expect(server.sent).toEqual([["7", { draft: DRAFT, foldAdditions: false }]]);
  });

  it("folds the bot's additions into a template started from the bot when asked", async () => {
    await dialog(async (setup) => {
      setup.startDraft("from-bot");
      await setup.saveDraft({ draft: DRAFT, foldAdditions: true });
    });
    expect(server.sent).toEqual([["7", { draft: DRAFT, foldAdditions: true }]]);
  });
});
