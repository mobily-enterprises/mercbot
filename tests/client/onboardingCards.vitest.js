import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// Setting a home up in amazing mode (plan item 13, J1): the picks come as cards in Mercbot's chat, Pick apps then Pick
// your crew, offered once to whoever runs a home that has only its main bot, and never while he's still getting to know
// them. What the home has already shows as there and can't be picked; Add to home sets the picks up one by one (each app
// installed from its template, then the bots on theirs), adding only. The apps', templates' and bots' routes are
// stand-ins that note each call and answer what the server would.
const log = vi.hoisted(() => []);
const answers = vi.hoisted(() => ({ installs: {}, adds: null, templates: null, templateReads: 0 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (_error, fallback) => fallback,
  appsApi: {
    templates: async () => {
      answers.templateReads += 1;
      if (answers.templates instanceof Error) throw answers.templates;
      return { templates: APP_TEMPLATES };
    },
    list: async () => ({ apps: [{ slug: "contacts", templateKey: "contacts" }] }),
    installTemplate: async (key, sample) => {
      log.push(["install", key, sample]);
      const answer = answers.installs[key];
      if (answer instanceof Error) throw answer;
      return answer || { published: true };
    }
  }
}));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { gallery: async () => ({ templates: BOT_TEMPLATES, categories: [] }) }
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    list: async () => ({ bots: [{ id: "1", isMain: true, template: { source: "library", tag: "general" } }] }),
    addBots: async (body) => {
      log.push(["addBots", body]);
      if (answers.adds instanceof Error) throw answers.adds;
      return {};
    }
  }
}));
// The bubbles read the home's apps again once the picks are in, so the new ones float in.
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({ appsChanged: () => log.push(["appsChanged"]) }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));

const { BOTS_AT_ONCE, SETUP_STEPS, appChoices, crewChoices, nextSetupCard, offersSetup, setUpPicks, setupSummary, togglePick } =
  await import("../../src/components/mercbot/setupCards.js");
const { default: MercbotSetupCards } = await import("../../src/components/mercbot/MercbotSetupCards.vue");

const APP_TEMPLATES = [
  { key: "orders", name: "Orders", description: "Who ordered what.", icon: "receipt", color: "#2B74D8" },
  { key: "contacts", name: "Contacts", description: "Everyone you know.", icon: "contacts", color: "#0E874E" },
  { key: "stock", name: "Stock", description: "What's on the shelves.", icon: "inventory", color: "#A15C00" }
];
const BOT_TEMPLATES = [
  { slug: "chef", tag: "chef", name: "Chef", description: "Plans the meals.", color: "#E42738", shape: "cloud" },
  { slug: "penny", tag: "bookkeeper", name: "Penny", description: "Keeps the books.", color: "#0E874E", shape: "round", featured: true },
  { slug: "general", tag: "general", name: "Mercbot", description: "Helps with anything.", color: "#FD690F", shape: "mercbot" }
];
const HOME = { amazing: true, manages: true, bots: [{ isMain: true }], offered: false, gettingToKnow: false };
const failure = (status) => Object.assign(new Error("refused"), { status });

beforeEach(() => {
  log.length = 0;
  answers.installs = {};
  answers.adds = null;
  answers.templates = null;
  answers.templateReads = 0;
});

describe("when Mercbot offers the setup cards", () => {
  it("offers them to whoever runs a home that has only its main bot, in amazing mode, once", () => {
    expect(offersSetup(HOME)).toBe(true);
    expect([
      offersSetup({ ...HOME, amazing: false }),
      offersSetup({ ...HOME, manages: false }),
      offersSetup({ ...HOME, offered: true }),
      offersSetup({ ...HOME, bots: [{ isMain: true }, { isMain: false }] }),
      offersSetup({ ...HOME, bots: null })
    ]).toEqual([false, false, false, false, false]);
  });

  it("still offers them while the only other bots are the starter apps' own", () => {
    expect(offersSetup({ ...HOME, bots: [{ isMain: true }, { isMain: false, starter: true }] })).toBe(true);
  });

  it("waits while he's still getting to know the person", () => {
    expect(offersSetup({ ...HOME, gettingToKnow: true })).toBe(false);
  });
});

describe("the picks", () => {
  it("come as two cards in order: Pick apps, then Pick your crew", () => {
    expect(SETUP_STEPS.map((step) => step.title)).toEqual(["Pick apps", "Pick your crew"]);
  });

  it("show the apps the home has already first, as there", () => {
    expect(appChoices(APP_TEMPLATES, [{ templateKey: "contacts" }]).map((item) => [item.id, item.there]))
      .toEqual([["contacts", true], ["orders", false], ["stock", false]]);
  });

  it("show the home's own bots first, then featured ones, then the rest", () => {
    const homeBots = [{ template: { source: "library", tag: "general" } }, { template: { source: "home", tag: "chef" } }];
    expect(crewChoices(BOT_TEMPLATES, homeBots).map((item) => [item.id, item.there])).toEqual([["general", true], ["penny", false], ["chef", false]]);
  });

  it("turn on and off with a tap, but never one the home has already", () => {
    const orders = { id: "orders", there: false };
    expect(togglePick([], orders)).toEqual(["orders"]);
    expect(togglePick(["orders"], orders)).toEqual([]);
    expect(togglePick([], { id: "contacts", there: true })).toEqual([]);
  });
});

describe("Add to home", () => {
  it("installs each app in turn, then adds the bots, telling each one's progress", async () => {
    const told = [];
    const calls = [];
    await setUpPicks({ apps: ["orders", "stock"], bots: ["penny"] }, (id, state) => told.push([id, state]), {
      installApp: async (key) => { calls.push(key); return key === "stock" ? { published: false } : { published: true }; },
      addBots: async (slugs) => { calls.push(slugs); }
    });
    expect(calls).toEqual(["orders", "stock", ["penny"]]);
    expect(told).toEqual([
      ["app:orders", "working"], ["app:orders", "done"],
      ["app:stock", "working"], ["app:stock", "draft"],
      ["bot:penny", "working"], ["bot:penny", "done"]
    ]);
  });

  it("counts one the home has already (409) as done, any other refusal as failed, and goes on", async () => {
    const states = {};
    await setUpPicks({ apps: ["orders", "stock"], bots: ["penny"] }, (id, state) => { states[id] = state; }, {
      installApp: async (key) => { throw failure(key === "orders" ? 409 : 500); },
      addBots: async () => { throw failure(500); }
    });
    expect(states).toEqual({ "app:orders": "done", "app:stock": "failed", "bot:penny": "failed" });
    expect(setupSummary(states)).toEqual({
      text: "1 app added. Your apps are a tap away on the + by the chat, and your crew is in Go to a room.",
      failed: "2 picks didn't go in. Ask me and I'll try again."
    });
  });

  it("adds many bots a few at a time", async () => {
    const batches = [];
    const slugs = Array.from({ length: BOTS_AT_ONCE + 1 }, (_, at) => `bot${at}`);
    await setUpPicks({ apps: [], bots: slugs }, () => {}, { installApp: async () => ({}), addBots: async (some) => { batches.push(some.length); } });
    expect(batches).toEqual([BOTS_AT_ONCE, 1]);
  });

  it("says when nothing new was added", () => {
    expect(setupSummary({})).toEqual({ text: "Nothing new was added.", failed: "" });
  });
});

describe("the cards in Mercbot's chat", () => {
  const cards = (drive) => rendered(MercbotSetupCards, { open: true, homeName: "Sara's Bakery" }, async (setup) => {
    await setup.load();
    await drive?.(setup);
  });

  it("start with Pick apps: Mercbot's line, each app a tile to tick, the home's own already there, and Next", async () => {
    const { html, setup } = await cards();
    expect(textOf(html)).toContain("Pick apps");
    // Mercbot's line over the card in the chat (the frame's intro).
    expect(setup.intro).toBe("Let's set up Sara's Bakery.");
    const tiles = [...html.matchAll(/<button[^>]*class="mb-setup__tile[^"]*"[^>]*aria-pressed="(true|false)"[^>]*>([\s\S]*?)<\/button>/gu)]
      .map(([, pressed, inside]) => [textOf(inside), pressed]);
    expect(tiles).toEqual([
      ["Contacts Everyone you know. In your home", "true"],
      ["Orders Who ordered what.", "false"],
      ["Stock What's on the shelves.", "false"]
    ]);
    expect(/<button[^>]*aria-pressed="true"[^>]*disabled/u.test(html) || /<button[^>]*disabled[^>]*aria-pressed="true"/u.test(html)).toBe(true);
    expect(textOf(html)).toContain("Next");
  });

  it("go on to Pick your crew, then set the picks up and say what arrived", async () => {
    const crew = await cards(async (setup) => {
      setup.toggle({ id: "orders", there: false });
      setup.next();
    });
    expect(textOf(crew.html)).toContain("Pick your crew");
    expect(textOf(crew.html)).toContain("Penny Keeps the books.");
    expect(textOf(crew.html)).toContain("Add to home");

    const done = await cards(async (setup) => {
      setup.toggle({ id: "orders", there: false });
      setup.next();
      setup.toggle({ id: "penny", there: false });
      await setup.next();
    });
    expect(log).toEqual([["install", "orders", false], ["addBots", { bots: [{ library: "penny" }] }], ["appsChanged"]]);
    expect(textOf(done.html)).toContain("1 app and 1 bot added.");
  });

  /** The problem the card shows and its button, as drawn: [words, pill]. */
  const problemShown = (html) => [...html.matchAll(/<p[^>]*class="mb-setup__problem"[^>]*>([\s\S]*?)<\/p>/gu)].map(([, inside]) => textOf(inside));

  it("show the server's own words when it refuses the ready-made apps and bots, with Try again", async () => {
    answers.templates = Object.assign(new Error("Only people in this home can see its apps."), { status: 403 });
    const { html } = await cards();
    expect(problemShown(html)).toEqual(["Only people in this home can see its apps. Try again"]);
  });

  it("say the ready-made apps and bots didn't load, and whose side it was, on a failure without words", async () => {
    answers.templates = Object.assign(new Error("Internal server error."), { status: 500 });
    const { html } = await cards();
    expect(problemShown(html)).toEqual(["The ready-made apps and bots didn't load. Something went wrong on Mercbot's side. Try again. Try again"]);
  });

  it("read them again on Try again, and show the tiles once they come", async () => {
    answers.templates = Object.assign(new Error("Internal server error."), { status: 500 });
    const { html } = await cards(async (setup) => {
      answers.templates = null;
      await setup.load();
    });
    const tiles = [...html.matchAll(/<span class="mb-setup__name">([^<]*)</gu)].map((match) => match[1]);
    expect([answers.templateReads, problemShown(html), tiles]).toEqual([3, [], ["Contacts", "Orders", "Stock"]]);
  });
});

// A copy's own cards after the setup cards (extensions.js `amazingSetupCards`): once Done is pressed, the shell shows the
// first whose `visible` answers yes; Not now, or closing before the picks are set up, shows none.
describe("after the setup cards", () => {
  const ending = (drive) => {
    const said = [];
    const props = { open: true, homeName: "Sara's Bakery", onDone: () => said.push("done"), onClose: () => said.push("close") };
    return rendered(MercbotSetupCards, props, async (setup) => {
      await setup.load();
      await drive(setup);
    }).then(() => said);
  };

  it("says it's done when Done is pressed once the picks are set up, and only closes on Not now", async () => {
    const done = await ending(async (setup) => {
      setup.next();
      await setup.next();
      setup.close();
    });
    const notNow = await ending((setup) => setup.close());
    expect([done, notNow]).toEqual([["done"], ["close"]]);
  });

  it("can't be closed while the picks are set up: it says neither done nor close", async () => {
    answers.installs.orders = new Promise(() => {});
    let stage = "";
    const said = await ending(async (setup) => {
      setup.toggle({ id: "orders", there: false });
      setup.next();
      setup.next();
      await Promise.resolve();
      setup.close();
      stage = setup.stage;
    });
    expect([said, stage]).toEqual([[], "setting"]);
  });

  it("goes on to the first of a copy's cards whose visible answers yes, a failed answer counting as no", async () => {
    const card = (title, visible) => ({ title, component: {}, visible });
    const entries = [card("Broken", async () => { throw new Error("offline"); }), card("Hidden", async () => false), card("Shown", async () => true), card("Later", undefined)];
    expect([(await nextSetupCard(entries))?.title, (await nextSetupCard([card("Always", undefined)]))?.title, await nextSetupCard([])]).toEqual(["Shown", "Always", null]);
  });
});
