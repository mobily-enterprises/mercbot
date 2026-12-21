import { beforeEach, describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { rendered } from "./ssrRendered.js";

// What the buttons of Who you are in a connected app do (D-93): an owner's Confirm, Refuse and Undo on the People list,
// and the person's own That's not me and Cancel, each sending its call and reading the lines again; a refused one says
// the server's words, or Mercbot's on a failure on the way, and keeps the lines. A read again that fails once the
// person's line was shown says so beside the line, never in its place. The app's routes are stand-ins: `me` is what
// reading who the person is gives (a later read refuses with `refuseRead`), `refuseAct` what an action throws, and `calls`
// each call made, in order.
const app = vi.hoisted(() => ({ me: null, people: [], refuseRead: null, refuseAct: null, calls: [] }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    appPerson: async (accountId) => {
      app.calls.push(["appPerson", accountId]);
      if (app.refuseRead && app.calls.filter(([name]) => name === "appPerson").length > 1) throw app.refuseRead;
      return app.me;
    },
    appPeople: async (accountId) => {
      app.calls.push(["appPeople", accountId]);
      return { people: app.people, more: 0 };
    },
    confirmAppPerson: async (accountId, userId) => {
      app.calls.push(["confirmAppPerson", accountId, userId]);
      if (app.refuseAct) throw app.refuseAct;
    },
    forgetAppPerson: async (accountId, userId) => {
      app.calls.push(["forgetAppPerson", accountId, userId]);
      if (app.refuseAct) throw app.refuseAct;
    }
  }
}));
const { default: MercbotAppPeople } = await import("../../src/components/mercbot/MercbotAppPeople.vue");

const PLUGIN = { id: "p1", name: "Basecamp" };
const PROPS = { plugin: PLUGIN, account: { id: "acc", label: "Work" } };
const PEOPLE = [
  { id: "p1", name: "Bruno", via: "picked", appUser: { name: "Bruno Bianchi" } },
  { id: "p2", name: "Dario", asked: { name: "Dario Ricci" } }
];
const PICKED = { person: { name: "Anna Rossi", teams: [{ name: "Design" }] }, via: "picked" };

beforeEach(() => Object.assign(app, { me: { person: null }, people: PEOPLE, refuseRead: null, refuseAct: null, calls: [] }));

/** The section read, `label`'s button pressed (the first so named) and its work done: the calls it made and its state. */
async function pressed(label, props = {}) {
  const section = await renderedWithPresses(MercbotAppPeople, { ...PROPS, ...props }, { drive: (setup) => setup.load() });
  app.calls = [];
  await pressOf(section.drawn, "MercbotPill", label)();
  return { calls: app.calls, problem: section.setup.problem, people: section.setup.people.map((person) => person.id) };
}

describe("an owner's buttons on a connected account's People list", () => {
  it("Confirm confirms the pick asked for, then reads the lines again", async () => {
    const { calls, problem } = await pressed("Confirm", { managesHome: true });
    expect(calls).toEqual([["confirmAppPerson", "acc", "p2"], ["appPerson", "acc"], ["appPeople", "acc"]]);
    expect(problem).toBe("");
  });

  it("Refuse forgets the pick asked for, then reads the lines again", async () => {
    const { calls } = await pressed("Refuse", { managesHome: true });
    expect(calls).toEqual([["forgetAppPerson", "acc", "p2"], ["appPerson", "acc"], ["appPeople", "acc"]]);
  });

  it("Undo forgets the pick confirmed, then reads the lines again", async () => {
    const { calls } = await pressed("Undo", { managesHome: true });
    expect(calls).toEqual([["forgetAppPerson", "acc", "p1"], ["appPerson", "acc"], ["appPeople", "acc"]]);
  });

  it("says the server's words when a Refuse is refused, and keeps the list", async () => {
    app.refuseAct = Object.assign(new Error("Only an owner or admin of the home can do that."), { status: 403 });
    const { calls, problem, people } = await pressed("Refuse", { managesHome: true });
    expect(calls).toEqual([["forgetAppPerson", "acc", "p2"]]);
    expect([problem, people]).toEqual(["Only an owner or admin of the home can do that.", ["p1", "p2"]]);
  });

  it("says That didn't work. and that Mercbot couldn't be reached when a Confirm failed on the way, and keeps the list", async () => {
    app.refuseAct = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    const { problem, people } = await pressed("Confirm", { managesHome: true });
    expect([problem, people]).toEqual(["That didn't work. Couldn't reach Mercbot. Check your connection and try again.", ["p1", "p2"]]);
  });
});

describe("the person's own buttons in a connected account", () => {
  it("That's not me forgets the person's own pick, then reads their line again", async () => {
    app.me = PICKED;
    const { calls } = await pressed("That's not me");
    expect(calls).toEqual([["forgetAppPerson", "acc", "me"], ["appPerson", "acc"]]);
  });

  it("Cancel takes back the pick waiting for an owner, then reads the line again", async () => {
    app.me = { person: null, asked: { name: "Anna Rossi" } };
    const { calls } = await pressed("Cancel");
    expect(calls).toEqual([["forgetAppPerson", "acc", "me"], ["appPerson", "acc"]]);
  });
});

describe("a read again that fails once the person's line was shown", () => {
  it("says the problem beside the line, which stays, with no Try again in its place", async () => {
    app.me = PICKED;
    app.refuseRead = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    const { text, setup } = await rendered(MercbotAppPeople, PROPS, async (section) => {
      await section.load();
      await section.forget("me");
    });
    expect(text).toBe(
      "Who you are in Basecamp Anna Rossi , picked and confirmed . Your bots read only your Basecamp teams: Design. That's not me Couldn't read who you are in Basecamp. Couldn't reach Mercbot. Check your connection and try again."
    );
    expect([setup.problem, setup.loadProblem]).toEqual(["Couldn't read who you are in Basecamp. Couldn't reach Mercbot. Check your connection and try again.", ""]);
  });
});
