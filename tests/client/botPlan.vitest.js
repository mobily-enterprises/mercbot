import { describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";

// Add bots' suggestions on the page (D-109): a plan shows at once, every bot ticked but those already in the home, and
// each new bot's template is written one call each, all at once, and once more by itself when that failed; Add waits
// while the ones ticked are being written, and counts and adds only those ready; one that couldn't be written says why,
// to try again or remove; a change keeps the templates written for the new bots it keeps with the same name and job,
// rewrites one renamed or given another job, and drops a template that answers after its plan changed. A plan names no section: the bots join the team (plan 5.2).
// The two routes (botsApi's suggestBots and draftTemplate) are a stand-in whose answers each test releases.
const stand = vi.hoisted(() => ({ asked: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => {
  const call = (route) => (body) => new Promise((resolve, reject) => stand.asked.push({ route, body, resolve, reject }));
  return { botsApi: { suggestBots: call("plan"), draftTemplate: call("draft") } };
});
const { firstNeeds, useBotPlan } = await import("../../src/components/mercbot/useBotPlan.js");

/** The two routes' calls from now on: each waits until the test answers it. */
function routes() {
  stand.asked = [];
  return { asked: stand.asked };
}
const bot = (key, extra = {}) => ({ key, name: key.split(":")[1], tag: key.split(":")[1].slice(0, 10), description: `Does ${key}.`, shape: "cloud", color: "#1E86FC", inHome: false, ...extra });
const PLAN = {
  summary: "Stock and a rota",
  question: null,
  bots: [
    bot("library:shop-stock-keeper", { library: "shop-stock-keeper" }),
    bot("library:review-replies", { library: "review-replies", inHome: true }),
    bot("new:rota", { new: true }),
    bot("new:payroll", { new: true })
  ],
  covered: []
};
const draftOf = (tag) => ({ tag, description: "A job.", greeting: "Hi {firstName}.", instructions: "You do it. Ask before anything leaves this chat.", skills: [] });

/** A plan suggested for "a shop with a rota", its answer given: the routes' calls, the planner, and whether it said it
 * was asking before the answer came. */
async function suggested() {
  const { asked } = routes();
  const planner = useBotPlan();
  const suggesting = planner.suggest("a shop with a rota");
  const asking = planner.asking.value;
  asked[0].resolve({ plan: PLAN });
  await suggesting;
  return { asked, planner, asking };
}
/** Both new bots' templates written, rota's then payroll's. */
async function writeBoth(asked) {
  asked[1].resolve({ draft: draftOf("rota") });
  await nextTurn();
  asked[2].resolve({ draft: draftOf("payroll") });
  await nextTurn();
}

describe("a suggestion on the page", () => {
  it("says it is asking, then shows the plan as soon as it answers", async () => {
    const { asked, planner, asking } = await suggested();
    expect(asking).toBe(true);
    expect(asked[0].body).toEqual({ describe: "a shop with a rota" });
    expect([planner.describe.value, planner.asking.value]).toEqual(["a shop with a rota", false]);
  });

  it("names no section", async () => {
    const { planner } = await suggested();
    expect(planner, "no section to name").not.toHaveProperty("section");
  });

  it("ticks every bot but the ones already in the home", async () => {
    const { planner } = await suggested();
    expect(planner.adding.value.map((entry) => entry.key), "all but the one in the home").toEqual(["library:shop-stock-keeper", "new:rota", "new:payroll"]);
  });

  it("writes every new bot's template at the same time, one call each, telling it the plan's other bots", async () => {
    const { asked, planner } = await suggested();
    expect(asked.slice(1).map((call) => [call.route, call.body.bot.name]), "both at once").toEqual([["draft", "rota"], ["draft", "payroll"]]);
    expect(asked[1].body).toEqual({
      purpose: "plan-bot",
      describe: "a shop with a rota",
      bot: { name: "rota", tag: "rota", description: "Does new:rota." },
      team: PLAN.bots.filter((entry) => entry.key !== "new:rota").map((entry) => ({ name: entry.name, description: entry.description }))
    });
    expect(planner.drafts.value["new:rota"].state).toBe("writing");
  });

  it("keeps Add waiting until every ticked bot's template is written", async () => {
    const { asked, planner } = await suggested();
    const waiting = [planner.ready.value];
    asked[1].resolve({ draft: draftOf("rota") });
    await nextTurn();
    waiting.push(planner.ready.value);
    asked[2].resolve({ draft: draftOf("payroll") });
    await nextTurn();
    expect([...waiting, planner.ready.value], "payroll is still being written").toEqual([false, false, true]);
  });

  it("adds the ticked bots together: a library bot by its key, a new one with its template", async () => {
    const { asked, planner } = await suggested();
    await writeBoth(asked);
    expect(planner.batch.value).toEqual({
      bots: [
        { library: "shop-stock-keeper" },
        { draft: draftOf("rota"), name: "rota", shape: "cloud", color: "#1E86FC" },
        { draft: draftOf("payroll"), name: "payroll", shape: "cloud", color: "#1E86FC" }
      ]
    });
  });

  it("keeps Add waiting with nothing ticked", async () => {
    const { asked, planner } = await suggested();
    await writeBoth(asked);
    planner.tick("library:shop-stock-keeper");
    planner.tick("new:rota");
    planner.tick("new:payroll");
    expect(planner.ready.value, "nothing ticked").toBe(false);
  });

  it("writes a template once more by itself when the first try failed, asking the same", async () => {
    const { asked, planner } = await suggested();
    asked[1].reject(Object.assign(new Error("Couldn't write a template from that. Try different words."), { status: 422 }));
    await nextTurn();
    expect([asked.length, asked[3].body, planner.drafts.value["new:rota"].state]).toEqual([4, asked[1].body, "writing"]);
    asked[3].resolve({ draft: draftOf("rota") });
    await nextTurn();
    expect(planner.drafts.value["new:rota"]).toEqual({ state: "ready", draft: draftOf("rota"), name: "rota", description: "Does new:rota." });
  });

  it("says Mercbot couldn't finish a template that failed twice, to try again or remove; Edit's template takes its place", async () => {
    const { asked, planner } = await suggested();
    asked[1].reject(Object.assign(new Error("Couldn't write a template from that. Try different words."), { status: 422 }));
    asked[2].reject(Object.assign(new Error("Bad gateway"), { status: 502 }));
    await nextTurn();
    asked[3].reject(Object.assign(new Error("Couldn't write a template from that. Try different words."), { status: 422 }));
    asked[4].reject(Object.assign(new Error("Bad gateway"), { status: 502 }));
    await nextTurn();
    expect([planner.drafts.value["new:rota"], planner.drafts.value["new:payroll"]]).toEqual([
      { state: "failed", message: "This bot's template couldn't be finished." },
      { state: "failed", message: "This bot's template couldn't be finished. Something went wrong on Mercbot's side. Try again." }
    ]);
    planner.tick("new:payroll");
    expect(planner.adding.value.map((entry) => entry.key)).toEqual(["library:shop-stock-keeper", "new:rota"]);
    planner.write("new:rota");
    expect(planner.drafts.value["new:rota"].state).toBe("writing");
    asked[5].resolve({ draft: draftOf("rota") });
    await nextTurn();
    expect(planner.ready.value).toBe(true);
    planner.useDraft("new:rota", draftOf("rota2"));
    expect(planner.batch.value.bots[1].draft.tag).toBe("rota2");
  });

  it("says a refusal with the server's words in them, and asks no more", async () => {
    const { asked, planner } = await suggested();
    asked[1].reject(Object.assign(new Error("Another template has the tag rota now. Remove this bot, or ask for the suggestions again."), { status: 400 }));
    await nextTurn();
    expect([asked.length, planner.drafts.value["new:rota"]]).toEqual([3, {
      state: "failed", message: "Another template has the tag rota now. Remove this bot, or ask for the suggestions again."
    }]);
  });

  it("counts and adds only the ticked bots that are ready, once none is being written", async () => {
    const { asked, planner } = await suggested();
    asked[1].resolve({ draft: draftOf("rota") });
    asked[2].reject(Object.assign(new Error("Bad gateway"), { status: 502 }));
    await nextTurn();
    asked[3].reject(Object.assign(new Error("Bad gateway"), { status: 502 }));
    await nextTurn();
    expect([planner.adding.value.length, planner.addable.value.map((entry) => entry.key), planner.ready.value, planner.batch.value.bots.length])
      .toEqual([3, ["library:shop-stock-keeper", "new:rota"], true, 2]);
  });

  // Rota comes back with the same name and job, so its template is still the one for it (a renamed one isn't: below).
  it("a change keeps the templates written for the new bots it keeps; one answering after the plan changed is dropped", async () => {
    const { asked } = routes();
    const planner = useBotPlan();
    const first = planner.suggest("a shop");
    asked[0].resolve({ plan: PLAN });
    await first;
    asked[1].resolve({ draft: draftOf("rota") });
    await nextTurn();

    const changed = { ...PLAN, bots: [PLAN.bots[0], PLAN.bots[2], bot("new:hiring", { new: true })] };
    const changing = planner.suggest("a shop", "and hiring, no payroll");
    expect(asked[3].body).toEqual({ describe: "a shop", plan: PLAN, change: "and hiring, no payroll" });
    asked[3].resolve({ plan: changed });
    await changing;
    expect(planner.describe.value, "what was described stays").toBe("a shop");
    expect(asked.slice(4).map((call) => call.body.bot.name), "only the new one is written").toEqual(["hiring"]);
    expect(planner.drafts.value["new:rota"]).toEqual({ state: "ready", draft: draftOf("rota"), name: "rota", description: "Does new:rota." });
    asked[2].resolve({ draft: draftOf("payroll") });
    await nextTurn();
    expect(planner.drafts.value["new:payroll"], "payroll's plan is gone").toBeUndefined();
  });

  it("a change that renames a new bot on the same tag writes its template again", async () => {
    const { asked, planner } = await suggested();
    await writeBoth(asked);
    const renamed = { ...PLAN, bots: [PLAN.bots[0], { ...PLAN.bots[2], name: "Shifts" }, PLAN.bots[3]] };
    const changing = planner.suggest("a shop", "call the rota bot Shifts");
    asked[3].resolve({ plan: renamed });
    await changing;
    expect([asked.slice(4).map((call) => call.body.bot), planner.drafts.value["new:rota"].state, planner.drafts.value["new:payroll"].state]).toEqual([
      [{ name: "Shifts", tag: "rota", description: "Does new:rota." }], "writing", "ready"
    ]);
  });

  it("a question is shown, with nothing to write, and a failure says why", async () => {
    const { asked } = routes();
    const planner = useBotPlan();
    const asking = planner.suggest("my business");
    asked[0].resolve({ plan: { summary: "", question: "What do you sell?", bots: [], covered: [] } });
    expect(await asking).toMatchObject({ question: "What do you sell?" });
    expect([planner.question.value, asked.length, planner.ready.value]).toEqual(["What do you sell?", 1, false]);

    const refused = planner.suggest("x");
    asked[1].reject(Object.assign(new Error("That's longer than 600 characters. Say it more briefly."), { status: 400 }));
    expect(await refused).toBe(null);
    expect(planner.failure.value).toBe("That's longer than 600 characters. Say it more briefly.");
    const failed = planner.suggest("x");
    asked[2].reject(Object.assign(new Error("Bad gateway"), { status: 502 }));
    await failed;
    expect(planner.failure.value).toBe("Mercbot couldn't suggest bots just now. Something went wrong on Mercbot's side. Try again.");
  });
});

describe("what a new bot needs to know", () => {
  it("is its Getting started skill's first three facts, each up to its colon (D-203)", () => {
    const draft = {
      skills: [
        { name: "Weekly rota", instructions: "- Nothing: here." },
        { name: "Getting started", instructions: "There is no interview.\n\nWhat to know. Save each fact:\n- Opening hours: when the shop opens.\n- Who works when: ask before the first rota.\n- How far ahead to plan: four weeks until told.\n- More: later." }
      ]
    };
    expect(firstNeeds(draft)).toEqual(["Opening hours", "Who works when", "How far ahead to plan"]);
  });

  // The library's own way of writing a fact, which the drafting call is shown (templateDrafts.js): "Fact. Must know
  // before acting: …", and a fact with no colon at all ("The voice. Until told, …").
  it("is each fact up to its first full stop or colon, as the library writes them", () => {
    const draft = {
      skills: [{
        name: "Getting started",
        instructions: "There is no interview.\n\nWhat to know:\n- What the business does. Must know before acting: ask before the first draft.\n- The voice. Until told, write warm and plain.\n- The blog's address, so you can avoid repeats: never asked up front."
      }]
    };
    expect(firstNeeds(draft)).toEqual(["What the business does", "The voice", "The blog's address, so you can avoid repeats"]);
  });

  it("is a setup interview's first three steps, each its first clause, without Ask, for a template written before", () => {
    const draft = {
      skills: [
        { name: "Weekly rota", instructions: "1. Ask nothing." },
        { name: "Setup interview", instructions: "1. Ask about the opening hours (days and times).\n2. Ask the person who works when; save it.\n3. Ask them how far ahead to plan?\n4. Ask more." }
      ]
    };
    expect(firstNeeds(draft)).toEqual(["The opening hours", "Who works when", "How far ahead to plan"]);
    expect(firstNeeds({ skills: [] })).toEqual([]);
    expect(firstNeeds(null)).toEqual([]);
  });
});

// A refusal the server gave no sentence for (only the transport's "Request failed with status 404.") is said in
// Mercbot's own words, never the transport's.
describe("a refusal without the server's words", () => {
  const bare = (status) => Object.assign(new Error(`Request failed with status ${status}.`), { status });

  it("says the plan couldn't be made, in plain words", async () => {
    const { asked } = routes();
    const planner = useBotPlan();
    const suggesting = planner.suggest("a shop");
    asked[0].reject(bare(404));
    await suggesting;
    expect(planner.failure.value).toBe("Mercbot couldn't suggest bots just now. Something went wrong on Mercbot's side. Try again.");
  });

  it("says a new bot's template couldn't be written, in plain words", async () => {
    const { asked } = routes();
    const planner = useBotPlan();
    const suggesting = planner.suggest("a shop");
    asked[0].resolve({ plan: { ...PLAN, bots: [bot("new:rota", { new: true })] } });
    await suggesting;
    asked[1].reject(bare(404));
    await nextTurn();
    expect(planner.drafts.value["new:rota"]).toEqual({ state: "failed", message: "It couldn't be written just now. Something went wrong on Mercbot's side. Try again." });
  });
});
