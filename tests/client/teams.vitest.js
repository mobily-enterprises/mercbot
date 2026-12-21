import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { addLabel, appOf, appsFor, botsToAdd, teamGroups } from "../../src/components/mercbot/teamChoice.js";
import { useNewBot } from "../../src/components/mercbot/useNewBot.js";

// Teams (D-105) and Add bots (D-109) on the page: the team screen lists the teams under For home and life and For
// work, adds the bots ticked that the home hasn't got and sets up each app asked for once. One bot joins the team and
// opens the person's direct chat with it, where it has said hello; Add N bots, a team's or a suggestion's, puts the
// bots on Team as the server answers them ({ bots, added, skipped }) and opens no chat (plan 5.2). The routes are a
// stand-in that records each call and answers what the server would.
const calls = vi.hoisted(() => []);
const answers = vi.hoisted(() => ({ byUrl: new Map(), fail: null }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      calls.push([options.method || "GET", url, options.body ?? null]);
      if (answers.fail) throw answers.fail;
      return answers.byUrl.get(`${options.method || "GET"} ${url}`) ?? null;
    }
  })
}));

const shop = {
  id: "shop",
  name: "Small shop",
  bots: [
    { slug: "shop-stock-keeper", name: "Restock", appTemplate: "stock", inHome: false },
    { slug: "social-post-calendar", name: "Chorus", inHome: true },
    { slug: "review-replies", name: "Kindly", inHome: false },
    { slug: "customer-follow-up", name: "Rapport", appTemplate: "crm", inHome: false },
    { slug: "receipts-and-invoices", name: "Docket", appTemplate: "stock", inHome: false }
  ]
};

beforeEach(() => {
  calls.length = 0;
  answers.byUrl = new Map();
  answers.fail = null;
  setCurrentHome("casa");
});

describe("the team screen", () => {
  it("adds the bots ticked that the home hasn't got, in the team's order, and says how many", () => {
    expect(botsToAdd(shop, new Set()).map((bot) => bot.name)).toEqual(["Restock", "Kindly", "Rapport", "Docket"]);
    expect(botsToAdd(shop, new Set(["review-replies"])).map((bot) => bot.name)).toEqual(["Restock", "Rapport", "Docket"]);
    expect(botsToAdd(null, new Set())).toEqual([]);
    expect([addLabel(1, false), addLabel(4, false), addLabel(4, true)]).toEqual(["Add 1 bot", "Add 4 bots", "Adding…"]);
  });

  it("sets up each app asked for once, only for the bots added, and none for someone who may not", () => {
    const apps = new Map([["stock", { key: "stock", name: "Stock" }], ["crm", { key: "crm", name: "Customers" }]]);
    const adding = botsToAdd(shop, new Set());
    expect(appsFor(adding, apps, new Set()).map((app) => app.key)).toEqual(["stock", "crm"]);
    expect(appsFor(adding, apps, new Set(["shop-stock-keeper"])).map((app) => app.key), "Docket, after Rapport, still wants it").toEqual(["crm", "stock"]);
    expect(appsFor(adding, apps, new Set(["shop-stock-keeper", "receipts-and-invoices"])).map((app) => app.key)).toEqual(["crm"]);
    expect(appsFor(adding, new Map(), new Set())).toEqual([]);
  });

  it("offers no app the home has already: a template makes one app in a home, and setting it up again is refused", () => {
    // The home's app templates as GET /apps-templates answers them: `inHome` the slug of the home's app from it.
    const apps = new Map([["stock", { key: "stock", name: "Stock", inHome: "stock" }], ["crm", { key: "crm", name: "Customers", inHome: null }]]);
    const adding = botsToAdd(shop, new Set());
    expect(appsFor(adding, apps, new Set()).map((app) => app.key)).toEqual(["crm"]);
    expect(adding.map((bot) => appOf(apps, bot)?.key ?? null), "nor a box to tick for it").toEqual([null, null, "crm", null]);
  });
});

describe("the list of teams", () => {
  it("lists the teams for home and life, then those for work, each in the gallery's order, and no empty heading", () => {
    const teams = [{ id: "family-home", for: "home" }, { id: "shop", for: "work" }, { id: "just-me", for: "home" }, { id: "sales", for: "work" }];
    expect(teamGroups(teams).map((group) => [group.name, group.teams.map((team) => team.id)])).toEqual([
      ["For home and life", ["family-home", "just-me"]],
      ["For work", ["shop", "sales"]]
    ]);
    expect(teamGroups(teams.filter((team) => team.for === "work")).map((group) => group.name)).toEqual(["For work"]);
  });
});

/** useNewBot with the team and the shell as records of what it did to them. */
function newBot() {
  const done = { updated: [], loaded: 0, opened: [], notes: [] };
  const team = { updateBot: (bot) => done.updated.push(bot.id), loadBots: async () => { done.loaded += 1; } };
  const made = useNewBot({ team, openDirect: async (botId) => { done.opened.push(botId); }, notify: (text) => done.notes.push(text) });
  return { made, done };
}

describe("One bot", () => {
  it("joins the team and opens your direct chat with it, then sets up the app asked for, ready to use", async () => {
    answers.byUrl.set("POST /api/w/casa/bots", { bot: { id: "12", name: "Chef" } });
    // Published at once (D-293).
    answers.byUrl.set("POST /api/w/casa/apps-templates/meals/install", { app: { slug: "meals", name: "Meals" }, errors: [], published: true });
    const { made, done } = newBot();
    made.openNewBot();
    expect([made.newBotOpen.value, made.newBotScreen.value]).toEqual([true, "start"]);
    await made.createBot({ name: "Chef", shape: "cloud", color: "#1E86FC", template: { library: "meal-planner" }, app: { key: "meals", name: "Meals" } });
    expect(calls).toEqual([
      ["POST", "/api/w/casa/bots", { name: "Chef", shape: "cloud", color: "#1E86FC", template: { library: "meal-planner" } }],
      ["POST", "/api/w/casa/apps-templates/meals/install", { sample: false, again: false, fresh: false }]
    ]);
    expect([done.updated, done.opened, made.newBotOpen.value, made.creating.value]).toEqual([["12"], ["12"], false, false]);
    expect(done.notes).toEqual(["The ready-made app Meals is installed and ready in BotApp Center."]);
  });

  it("adds a bot a person shared from its link, and says when it couldn't be made, opening nothing", async () => {
    answers.byUrl.set("POST /api/w/casa/bots/from-template", { bot: { id: "13", name: "Otto" } });
    const { made, done } = newBot();
    made.openNewBot("otto-abc");
    await made.createBot({ name: "Otto", link: "otto-abc" });
    expect(calls).toEqual([["POST", "/api/w/casa/bots/from-template", { slug: "otto-abc" }]]);
    expect(done.opened).toEqual(["13"]);

    made.openNewBot();
    answers.fail = Object.assign(new Error("Bad gateway"), { status: 502 });
    await made.createBot({ name: "Chef" });
    expect([made.newBotOpen.value, made.createError.value, done.opened]).toEqual([true, "Your bot couldn't be created. Try again.", ["13"]]);
  });
});

describe("Add N bots", () => {
  it("puts a set's bots among the home's as the server has them, opens no chat, sets up the apps asked for, and says it all once", async () => {
    const listed = { bots: [{ id: "1", name: "Milo" }, { id: "8", name: "Restock" }, { id: "9", name: "Replies" }], added: ["8", "9"], skipped: ["social-post-calendar"] };
    answers.byUrl.set("POST /api/w/casa/teams/shop", listed);
    // Kept as a draft: publishing it was refused (D-293).
    answers.byUrl.set("POST /api/w/casa/apps-templates/stock/install", { app: { slug: "stock", name: "Stock" }, errors: [], published: false, publishError: "Not published." });
    const { made, done } = newBot();
    made.openTeams();
    expect([made.newBotOpen.value, made.newBotScreen.value]).toEqual([true, "teams"]);
    await made.addTeam({ teamId: "shop", templates: ["shop-stock-keeper", "review-replies"], apps: [{ key: "stock", name: "Stock" }] });
    expect(calls).toEqual([
      ["POST", "/api/w/casa/teams/shop", { templates: ["shop-stock-keeper", "review-replies"] }],
      ["POST", "/api/w/casa/apps-templates/stock/install", { sample: false, again: false, fresh: false }]
    ]);
    expect([done.updated, done.opened, made.newBotOpen.value]).toEqual([["1", "8", "9"], [], false]);
    // Said once, by name, with where they are and what came of the apps: a second note would take the first's place.
    expect(done.notes).toEqual([
      "Added Restock and Replies. They're under Bots in the sidebar. 1 already in this home was left out. " +
        "The ready-made app Stock is set up as a draft in BotApp Center for you to review and publish."
    ]);
  });

  it("adds a suggestion's bots ticked, with no section, and says plainly when a new template is refused (D-109)", async () => {
    answers.byUrl.set("POST /api/w/casa/bots/batch", { bots: [{ id: "8", name: "Rota" }], added: ["8"], skipped: [] });
    const { made, done } = newBot();
    made.openNewBot();
    const chosen = [{ library: "shop-stock-keeper" }, { draft: { tag: "rota" }, name: "Rota", shape: "storm", color: "#F59312" }];
    await made.addBots({ bots: chosen, apps: [] });
    expect(calls).toEqual([["POST", "/api/w/casa/bots/batch", { bots: chosen }]]);
    expect([made.newBotOpen.value, done.opened, done.notes]).toEqual([false, [], ["Added Rota. It's under Bots in the sidebar."]]);

    made.openNewBot();
    // The server's refusal of a suggested template names its parts ("tag: …"), which aren't the person's to put right here.
    answers.fail = Object.assign(new Error("The template isn't ready to save: tag: Another template already has this tag."), {
      status: 422, code: "bots_template_draft_invalid", params: { problems: [{ field: "tag", text: "Another template already has this tag." }] }
    });
    await made.addBots({ bots: chosen, apps: [] });
    expect([made.newBotOpen.value, made.createError.value]).toEqual([true, "A suggested bot couldn't be made as it was suggested, so none were added. Describe what you need again for new suggestions."]);
    answers.fail = Object.assign(new Error("Network request failed."), { status: 0 });
    await made.addBots({ bots: chosen, apps: [] });
    expect(made.createError.value).toBe("The bots couldn't be added. Try again.");
  });

  it("keeps the screen open with the server's words when every bot chosen is there already, and its own otherwise", async () => {
    const { made, done } = newBot();
    made.openTeams();
    answers.fail = Object.assign(new Error("Every bot you chose is already in this home."), { status: 409 });
    await made.addTeam({ teamId: "shop", templates: ["review-replies"] });
    expect([made.newBotOpen.value, made.createError.value, made.creating.value]).toEqual([true, "Every bot you chose is already in this home.", false]);
    answers.fail = Object.assign(new Error("Network request failed."), { status: 0 });
    await made.addTeam({ teamId: "shop", templates: ["review-replies"] });
    expect(made.createError.value).toBe("The set couldn't be added. Try again.");
    expect([done.updated, done.opened, done.notes]).toEqual([[], [], []]);
  });
});
