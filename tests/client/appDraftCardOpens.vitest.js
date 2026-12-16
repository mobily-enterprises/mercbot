import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// The Builder's draft card in a chat (D-35, D-71): once the person publishes it there, the card leads on to the app it
// made, live, at its own address (a preview of the draft it had open is no more), rather than ending at "Published as
// version 3." The routes and the way an app opens are stand-ins.
const calls = vi.hoisted(() => ({ opened: [], refusal: null }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app, path = "") => calls.opened.push([app.slug, path]) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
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
