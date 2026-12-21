import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// The Builder's draft card in a chat (D-35, D-71): once the person publishes it there, the card leads on to the app it
// made, live, at its own address (a preview of the draft it had open is no more), rather than ending at "Published as
// version 3." Shown again later (a reload), a card whose draft is no longer the app's says it was published or replaced.
// The routes and the way an app opens are stand-ins.
const calls = vi.hoisted(() => ({ opened: [], refusal: null, draftVersionId: null, reads: [] }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app, path = "") => calls.opened.push([app.slug, path]) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    list: async () => {
      calls.reads.push("the home's apps");
      return { apps: [{ slug: "pantry", draftVersionId: calls.draftVersionId }, { slug: "budget", draftVersionId: "21" }], pins: [] };
    },
    publish: async () => {
      if (calls.refusal) throw calls.refusal;
      return { number: 3 };
    }
  }
}));
const { default: MercbotAppDraftCard } = await import("../../src/components/apps/MercbotAppDraftCard.vue");

describe("an app draft's card", () => {
  it("offers to open the app it published, live", async () => {
    const message = { body: { slug: "pantry", name: "Pantry", summary: "Adds a shopping list" } };
    const { html } = await rendered(MercbotAppDraftCard, { message }, async (setup) => {
      await setup.publish();
      setup.openLive();
    });
    const buttons = [...html.matchAll(/<button[\s\S]*?<\/button>/gu)].map(([button]) => textOf(button));
    expect([html.includes("Published as version 3."), buttons, calls.opened]).toEqual([true, ["Open Pantry"], [["pantry", "/apps/pantry"]]]);
  });

  it("says the draft has been published or replaced when the server answers apps_draft_missing, whatever its words", async () => {
    // As JSKIT's client makes a refusal (http-runtime's buildHttpError): its code on the error itself.
    calls.refusal = Object.assign(new Error("Pantry's draft went live a moment ago."), { status: 409, code: "apps_draft_missing" });
    const { text } = await rendered(MercbotAppDraftCard, { message: { body: { slug: "pantry", name: "Pantry", summary: "Adds a shopping list" } } }, (setup) => setup.publish());
    calls.refusal = null;
    expect(text).toBe("App draft · Pantry Adds a shopping list This draft has been published or replaced.");
  });

  it("shows another refusal in the server's own words, keeping Preview and Publish", async () => {
    calls.refusal = Object.assign(new Error("Only the home's owners and admins can publish."), { status: 403 });
    const { text } = await rendered(MercbotAppDraftCard, { message: { body: { slug: "pantry", name: "Pantry", summary: "Adds a shopping list" } } }, (setup) => setup.publish());
    calls.refusal = null;
    expect(text).toBe("App draft · Pantry Adds a shopping list Try it in Preview on practice data, then press Publish to start using it. Preview Publish Only the home's owners and admins can publish.");
  });
});

describe("an app draft's card shown again", () => {
  const DRAFT = { body: { slug: "pantry", name: "Pantry", summary: "Adds a shopping list", versionId: "11" } };
  const shown = async (message) => (await rendered(MercbotAppDraftCard, { message }, (setup) => setup.checkDraft())).text;

  it("says the draft has been published or replaced once the app's draft is another", async () => {
    calls.draftVersionId = "12";
    expect(await shown(DRAFT)).toBe("App draft · Pantry Adds a shopping list This draft has been published or replaced.");
  });

  it("says the draft has been published or replaced once the app has no draft", async () => {
    calls.draftVersionId = null;
    expect(await shown(DRAFT)).toBe("App draft · Pantry Adds a shopping list This draft has been published or replaced.");
  });

  it("keeps Preview and Publish while its draft is still the app's", async () => {
    calls.draftVersionId = "11";
    expect(await shown(DRAFT)).toBe("App draft · Pantry Adds a shopping list Try it in Preview on practice data, then press Publish to start using it. Preview Publish");
  });

  it("reads nothing for a template's card, which names no draft, and keeps Preview and Publish", async () => {
    calls.reads.length = 0;
    const text = await shown({ body: { slug: "pantry", name: "Pantry", summary: "From the ready-made app Pantry" } });
    expect([calls.reads, text]).toEqual([[], "App draft · Pantry From the ready-made app Pantry Try it in Preview on practice data, then press Publish to start using it. Preview Publish"]);
  });
});

// A chat can hold many draft cards (each Builder save in it posts one): shown together, as a chat opens, they read the
// home's apps once, never the whole of each app.
describe("several app draft cards shown together", () => {
  it("read the home's apps once between them", async () => {
    calls.reads.length = 0;
    calls.draftVersionId = "12";
    const cards = [
      { body: { slug: "pantry", name: "Pantry", summary: "Adds a shopping list", versionId: "11" } },
      { body: { slug: "pantry", name: "Pantry", summary: "Adds a pantry screen", versionId: "12" } },
      { body: { slug: "budget", name: "Budget", summary: "Adds a chart", versionId: "20" } }
    ];
    // Each card's own setup, then each one's check started in the same moment, as cards mounted together start them.
    const setups = [];
    for (const message of cards) await rendered(MercbotAppDraftCard, { message }, (setup) => { setups.push(setup); });
    await Promise.all(setups.map((setup) => setup.checkDraft()));
    const states = setups.map((setup) => setup.state);
    expect([calls.reads, states]).toEqual([["the home's apps"], ["gone", "draft", "gone"]]);
  });
});
