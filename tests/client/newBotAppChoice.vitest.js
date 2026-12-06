import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { textOf } from "./ssrRendered.js";

// One bot in Add bots (MercbotNewBotDialog.vue), for an owner or admin, on a library template that works with an app the
// home hasn't got: its "Also set up the … app" box, ticked as it starts, sends the app with Create bot, and unticked
// sends none; and Enter in Bot name creates the bot as Create bot does. The routes are stand-ins; the parts with screens
// of their own render nothing, and the dialog renders in place, as it does once it's open in a browser. The box's and the
// field's own events are sent as the person's would be.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { homeTemplates: async () => ({ templates: [] }), suggestBots: () => new Promise(() => {}) } }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { template: async () => ({ slug: "meal-planner", team: "home", tag: "meals", name: "Meal planner", description: "Plans the week.", creator: "Mercbot", appTemplate: "meals", skills: [] }) }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({ templates: [{ key: "meals", name: "Meals", inHome: null }], canManage: true }) } }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => none);
vi.mock("../../src/components/templates/TemplateContents.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotDescribeBox.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPlanReview.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTeamScreen.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
const { default: MercbotNewBotDialog } = await import("../../src/components/mercbot/MercbotNewBotDialog.vue");

const MEALS = { key: "meals", name: "Meals", inHome: null, canManage: true };

/**
 * Add bots with the Meal planner chosen and read, after `drive`: its words, the bots it asked to create, its setup, and
 * the own events of its "Also set up" box and its Bot name field, whichever its step shows.
 */
async function addBots(drive = () => {}) {
  const created = [];
  let setup = null;
  const parts = {};
  const app = createSSRApp({ render: () => h(MercbotNewBotDialog, { modelValue: true, onCreate: (bot) => created.push(bot) }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type === MercbotNewBotDialog) {
        setup = this.$.setupState;
        await setup.choose({ library: "meal-planner" });
        await drive(setup);
      }
      if (this.$.type.name === "VCheckbox") parts.box = this.$.vnode.props;
      if (this.$.type.name === "VTextField" && this.$.vnode.props["aria-label"] === "Bot name") parts.name = this.$.vnode.props;
    }
  });
  const text = textOf((await renderToString(app)).replaceAll("&#39;", "'"));
  return { text, created, setup, parts };
}

describe("a library bot's app, for an owner or admin", () => {
  it("is offered, ticked, as a draft to review", async () => {
    const { text, setup } = await addBots();
    expect(text).toContain("Also set up the Meals app it works with, as a draft for you to review");
    expect(setup.withApp).toBe(true);
  });

  it("is sent with Create bot while its box is ticked", async () => {
    const { created, setup } = await addBots();
    setup.toLook();
    setup.create();
    expect(created).toEqual([{ name: "Meal planner", shape: setup.shape, color: setup.shownColor, template: { library: "meal-planner" }, app: MEALS }]);
  });

  it("is not sent once its box is unticked", async () => {
    const { created, setup, parts } = await addBots();
    parts.box["onUpdate:modelValue"](false);
    setup.toLook();
    setup.create();
    expect(created).toStrictEqual([{ name: "Meal planner", shape: setup.shape, color: setup.shownColor, template: { library: "meal-planner" } }]);
  });
});

describe("Name your bot's Bot name field", () => {
  it("creates the bot on Enter, as Create bot does", async () => {
    const { created, setup, parts } = await addBots((page) => page.toLook());
    parts.name["onUpdate:modelValue"]("  Nonna ");
    parts.name.onKeydown({ key: "Enter", preventDefault: () => {}, stopPropagation: () => {} });
    expect(created).toEqual([{ name: "Nonna", shape: setup.shape, color: setup.shownColor, template: { library: "meal-planner" }, app: MEALS }]);
  });
});
