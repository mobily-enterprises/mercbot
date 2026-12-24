import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// An app draft's card in a chat the person reads without being one of its people (a public room they left while it's
// open): Publish there tells the chat (app-published), which needs a seat (403 bots_chat_join_first), so the card offers
// Preview but no Publish, and says why. The routes are stand-ins.
const calls = vi.hoisted(() => ({ published: [], told: [] }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    list: async () => ({ apps: [], pins: [] }),
    publish: async (slug) => {
      calls.published.push(slug);
      return { number: 3 };
    }
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { appPublished: async (chatId) => { calls.told.push(chatId); } }
}));
const { default: MercbotAppDraftCard } = await import("../../src/components/apps/MercbotAppDraftCard.vue");

const message = { body: { slug: "pantry", name: "Pantry", summary: "Adds a shopping list" } };

describe("an app draft's card for someone not in its chat", () => {
  it("offers Preview but no Publish, says to join the room, and publishes nothing when asked", async () => {
    calls.published.length = 0;
    calls.told.length = 0;
    const { text } = await rendered(MercbotAppDraftCard, { message, chatId: "9", seated: false }, (setup) => setup.publish());
    expect([text, calls.published, calls.told]).toEqual([
      "App draft · Pantry Adds a shopping list Try it in Preview on practice data. Join this room to publish it from here. Preview",
      [],
      []
    ]);
  });

  it("publishes and tells the chat for one of its people", async () => {
    calls.published.length = 0;
    calls.told.length = 0;
    const { text } = await rendered(MercbotAppDraftCard, { message, chatId: "9", seated: true }, (setup) => setup.publish());
    expect([text, calls.published, calls.told]).toEqual([
      "App draft · Pantry Adds a shopping list Published as version 3. Open Pantry",
      ["pantry"],
      ["9"]
    ]);
  });
});
