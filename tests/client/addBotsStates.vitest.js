import { beforeEach, describe, expect, it, vi } from "vitest";
import { PLACE_ALERT, buttonNamed, elements, keepsFocus, rendered } from "./ssrRendered.js";

// Add bots (MercbotNewBotDialog.vue) while what it shows is read, and when it couldn't be: a template's shape while it
// loads; a link whose bot is gone said apart from any other failure, which has Try again; the home's own templates that
// didn't load said on One bot, with Try again; a plan being asked for that a stray click can't throw away; and Create
// keeping its focus while the bot is made. The routes are stand-ins; the parts with screens of their own render nothing,
// and the dialog renders in place, as it does once it's open in a browser.
const server = vi.hoisted(() => ({ template: null, homeTemplates: null, homeReads: 0 }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: () => {
      server.homeReads += 1;
      return server.homeTemplates();
    },
    homeTemplate: () => server.template(),
    suggestBots: () => new Promise(() => {})
  }
}));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { template: () => server.template() } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({ templates: [] }) } }));
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      props: { persistent: Boolean },
      setup: (props, { slots }) => () => h("div", { class: "v-dialog", "data-persistent": String(props.persistent) }, slots.default?.())
    })
  };
});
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

const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const GONE = Object.assign(new Error("Request failed with status 404."), { status: 404 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const addBots = (props, drive) => rendered(MercbotNewBotDialog, { modelValue: true, ...props }, drive);

beforeEach(() => {
  server.homeReads = 0;
  server.homeTemplates = async () => ({ templates: [] });
  server.template = () => new Promise(() => {});
});

describe("a template chosen in Add bots", () => {
  it("shows its shape while it loads, never an empty box", async () => {
    const { html } = await addBots({}, (setup) => { setup.choose({ library: "chef" }); });
    expect(html).toContain("v-skeleton-loader");
    expect(html).not.toContain("aria-label=\"Loading the template\"></div>");
  });

  it("from a link whose bot is gone, says so", async () => {
    server.template = async () => { throw GONE; };
    const { html, text } = await addBots({ templateSlug: "shared-chef" }, settle);
    expect(html).toMatch(PLACE_ALERT);
    expect(text).toContain("All templates There's no bot at that link. It may have been removed. Back");
  });

  it("from a link that didn't load for another reason, says that, with Try again, which loads it", async () => {
    server.template = async () => { throw OFFLINE; };
    let loaded = null;
    const { html, text } = await addBots({ templateSlug: "shared-chef" }, async (setup) => {
      await settle();
      server.template = async () => ({ slug: "shared-chef", name: "Chef", tag: "chef", description: "Cooks.", creator: "Anna" });
      const again = setup.loadProblem;
      await setup.choose(setup.chosen);
      loaded = [again, setup.detail?.name];
      server.template = async () => { throw OFFLINE; };
      await setup.choose(setup.chosen);
    });
    expect(html).toMatch(PLACE_ALERT);
    expect(text).toContain("That bot couldn't be loaded. Try again");
    expect(loaded).toEqual(["That bot couldn't be loaded.", "Chef"]);
  });

  it("says the server's own words when it refused the template", async () => {
    server.template = async () => { throw Object.assign(new Error("Only people in this home can see its templates."), { status: 403 }); };
    const { text } = await addBots({}, (setup) => setup.choose({ home: "4" }));
    expect(text).toContain("Only people in this home can see its templates. Try again");
  });
});

describe("One bot when the home's templates didn't load", () => {
  it("says so above the templates, with Try again", async () => {
    server.homeTemplates = async () => { throw OFFLINE; };
    const { html, text } = await addBots({}, async (setup) => {
      await settle();
      await setup.toPicker();
    });
    expect(html).toMatch(PLACE_ALERT);
    expect(text).toContain("What will it do? Your home's templates didn't load. Try again");
  });

  it("lists them after Try again", async () => {
    server.homeTemplates = async () => { throw OFFLINE; };
    const { setup, html } = await addBots({}, async (state) => {
      await settle();
      server.homeTemplates = async () => ({ templates: [{ id: "4", tag: "dinners" }] });
      await state.loadHome();
    });
    expect([server.homeReads, setup.homeTags, PLACE_ALERT.test(html)]).toEqual([2, ["dinners"], false]);
  });
});

describe("Add bots while Mercbot plans", () => {
  it("isn't closed by a click outside or Close until the plan comes", async () => {
    const told = [];
    const { html } = await addBots({ "onUpdate:modelValue": (value) => told.push(value) }, (setup) => {
      setup.suggest("a cook and a cleaner");
      setup.close();
    });
    expect(html).toContain("data-persistent=\"true\"");
    expect(told).toEqual([]);
  });
});

describe("Create while the bot is made", () => {
  it("keeps its focus, marked unavailable, with the name field, and sends nothing more", async () => {
    const created = [];
    const { html } = await addBots({ busy: true, onCreate: (bot) => created.push(bot) }, (setup) => {
      setup.choose({ general: true });
      setup.name = "Chef";
      setup.create();
    });
    expect(keepsFocus(buttonNamed(html, "Creating…"))).toEqual(["enabled", "true"]);
    const [field] = elements(html, /aria-label="Bot name"/u);
    expect(["disabled" in field, "readonly" in field]).toEqual([false, true]);
    expect(created).toEqual([]);
  });
});
