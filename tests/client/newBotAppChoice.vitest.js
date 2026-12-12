import { afterEach, describe, expect, it, vi } from "vitest";
import { keyEvent, pressOf, renderedWithPresses } from "./ssrPresses.js";

// One bot in Add bots (MercbotNewBotDialog.vue), for an owner or admin, on a library template that works with an app the
// home hasn't got: its "Also set up the … app" box, ticked as it starts, sends the app with Create bot, and unticked
// sends none; and Enter in Bot name creates the bot as Create bot does. The routes are stand-ins; the parts with screens
// of their own render nothing, and the dialog renders in place, as it does once it's open in a browser. The box's and the
// field's own events are sent as the person's would be.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { homeTemplates: async () => ({ templates: [] }), suggestBots: () => new Promise(() => {}) } }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { template: async () => ({ slug: "meal-planner", team: "home", tag: "meals", name: "Meal planner", description: "Plans the week.", creator: "Mercbot", appTemplate: "meals", skills: [] }) }
}));
// The home's apps' route answers as a test sets it (`apps.answer`); by default with the Meals app, which an owner may set up.
const APPS = vi.hoisted(() => async () => ({ templates: [{ key: "meals", name: "Meals", inHome: null }], canManage: true }));
const apps = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: () => (apps.answer || APPS)() } }));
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
afterEach(() => {
  apps.answer = null;
});

/**
 * Add bots with the Meal planner chosen and read, after `drive`: its words, the bots it asked to create, its setup, and
 * the own events of its "Also set up" box and its Bot name field, whichever its step shows.
 */
async function addBots(drive = () => {}) {
  const created = [];
  const { text, setup, drawn } = await renderedWithPresses(MercbotNewBotDialog, { modelValue: true, onCreate: (bot) => created.push(bot) }, {
    drive: async (dialog) => {
      await dialog.choose({ library: "meal-planner" });
      await drive(dialog);
    }
  });
  const parts = {
    tick: (ticked) => pressOf(drawn, "VCheckbox", undefined, "onUpdate:modelValue")(ticked),
    name: (words) => pressOf(drawn, "VTextField", "Bot name", "onUpdate:modelValue")(words),
    press: (key) => pressOf(drawn, "VTextField", "Bot name", "onKeydown")(keyEvent(key))
  };
  return { text, created, setup, parts };
}

describe("a library bot's app, for an owner or admin", () => {
  it("is offered, ticked, ready to use", async () => {
    const { text, setup } = await addBots();
    expect(text).toContain("Also set up the Meals app it works with, ready to use");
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
    parts.tick(false);
    setup.toLook();
    setup.create();
    expect(created).toStrictEqual([{ name: "Meal planner", shape: setup.shape, color: setup.shownColor, template: { library: "meal-planner" } }]);
  });
});

// The home's apps that couldn't be read: the failure is said where the offer to set the app up would be, in the
// server's words, with Try again, which reads them again; never the offer silently missing.
describe("a library bot's app when the home's apps couldn't be read", () => {
  const OFFER = "Also set up the Meals app it works with, ready to use";
  const down = async () => { throw Object.assign(new Error("Mercbot couldn't reach BotApps just now."), { status: 503, code: "apps.unreachable" }); };

  it("says why where the offer would be, with Try again", async () => {
    apps.answer = down;
    const { text, setup } = await addBots();
    expect([text.includes("Mercbot couldn't reach BotApps just now. Try again"), text.includes(OFFER), setup.appChoice]).toEqual([true, false, null]);
  });

  it("offers the app once Try again reads them", async () => {
    apps.answer = down;
    const { text } = await addBots(async (setup) => {
      apps.answer = null;
      await setup.loadApp(setup.chosen);
    });
    expect([text.includes("couldn't reach BotApps"), text.includes(OFFER)]).toEqual([false, true]);
  });
});

describe("Name your bot's Bot name field", () => {
  it("creates the bot on Enter, as Create bot does", async () => {
    const { created, setup, parts } = await addBots((page) => page.toLook());
    parts.name("  Nonna ");
    parts.press("Enter");
    expect(created).toEqual([{ name: "Nonna", shape: setup.shape, color: setup.shownColor, template: { library: "meal-planner" }, app: MEALS }]);
  });
});
