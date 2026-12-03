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
vi.mock("../../src/components/templates/TemplateTested.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ props: { template: { type: Object, required: true } }, setup: (props) => () => h("span", { "data-tested-badge": "" }, props.template.tested ? "Tested" : "Not tested yet") }) };
});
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
    expect(text).toContain("There's no bot at that link. It may have been removed. Back");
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

// The last step's button says what it makes, as Add bot and Add N bots do (User experience pass).
describe("the last step of One bot", () => {
  it("names its button Create bot", async () => {
    const { html } = await addBots({}, (setup) => {
      setup.choose({ general: true });
      setup.name = "Chef";
    });
    expect([Boolean(buttonNamed(html, "Create bot")), Boolean(buttonNamed(html, "Create"))]).toEqual([true, false]);
  });
});

// A library bot that works with an app, for someone who can't add apps: it names where an owner or admin adds it, by
// the names BotApp Center shows (D-207).
describe("a template that works with an app, for a member", () => {
  it("says an owner or admin adds the app from BotApp Center → Get BotApps", async () => {
    server.template = async () => ({ tag: "meals", name: "Meal planner", description: "Plans the week.", appTemplate: "meals", skills: [] });
    const { text } = await addBots({}, async (setup) => {
      setup.chosen = { library: "meals" };
      setup.step = "preview";
      setup.detail = { tag: "meals", name: "Meal planner", description: "Plans the week.", appTemplate: "meals", skills: [] };
      setup.appChoice = { key: "meals", name: "Meals", canManage: false };
    });
    expect(text).toContain("It works with a Meals app, which an owner or admin of this home can add from BotApp Center → Get BotApps.");
  });
});

// Name your bot starts with a name, as the welcome offers names, so Create bot is one press away: a library template's
// own name, else a name no bot of the home has yet, chosen so typing replaces it (UX pass).
describe("Name your bot", () => {
  it("suggests a name no bot of the home has for the General helper", async () => {
    const { setup } = await addBots({ bots: [{ id: "1", name: "Juno" }, { id: "2", name: "milo" }] }, (page) => {
      page.choose({ general: true });
    });
    expect([setup.step, setup.name]).toEqual(["look", "Iris"]);
  });
});

// One way back on each inner screen (UX pass): the Back at its foot, beside what goes on, never a second link at the top.
// (One bot's own way back, its "Add bots" link, is its only one: it stays in the page, hidden, while another screen shows.)
describe("the inner screens of Add bots", () => {
  const backs = (html) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([whole, inside]) => [whole, inside.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim()])
    .filter(([whole, words]) => (/mb-ctemp__step-link/u.test(whole) && !/mb-newbot__back/u.test(whole)) || words === "Back").map(([, words]) => words);

  it("have one Back each: a template chosen, and naming the bot", async () => {
    server.template = async () => ({ tag: "meals", name: "Pantry", description: "Plans the week.", skills: [] });
    const preview = await addBots({}, async (setup) => {
      setup.choose({ library: "weekly-meal-planner" });
      await settle();
    });
    expect(backs(preview.html)).toEqual(["Back"]);
    const look = await addBots({}, (setup) => setup.choose({ general: true }));
    expect(backs(look.html)).toEqual(["Back"]);
  });
});

// A template chosen in Add bots shows Tested once Mercbot's team checked it, and nothing otherwise: "Not tested yet"
// read as a warning on a bot of Mercbot's own (UX pass); the gallery's page still says it (D-43).
describe("a library template chosen in Add bots", () => {
  const chosen = async (tested) => (await addBots({}, async (setup) => {
    server.template = async () => ({ tag: "meals", name: "Pantry", description: "Plans the week.", creator: "the Mercbot team", skills: [], team: true, tested });
    setup.choose({ library: "weekly-meal-planner" });
    await settle();
  })).html;

  it("says Tested when it was checked, and nothing when it wasn't", async () => {
    expect(await chosen("2026-11-30")).toContain("<span data-tested-badge>Tested</span>");
    expect(await chosen(null)).not.toContain("data-tested-badge");
  });
});
