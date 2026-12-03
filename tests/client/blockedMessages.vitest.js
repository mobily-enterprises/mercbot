import { describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// A person you blocked, in a room you share (D-227): each of their messages shows as one line, "Message from someone you
// blocked", until you choose Show for it; your own and everyone else's show as they are. The block list is a stand-in in
// which Ben is blocked; the app cards the timeline may show render nothing.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: (id) => String(id) === "2" }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

setCurrentHome("rossi");
const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CARLA = { userId: "3", name: "Carla Rossi" };
const KITCHEN = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [ANNA, BEN, CARLA], bots: [] };
const said = (id, author, text) => ({ id, kind: "text", role: "user", authorUserId: author.userId, authorBotId: null, body: { text }, createdAt: "2026-12-03T10:00:00.000Z" });
const MESSAGES = [said("1", BEN, "Oak or walnut?"), said("2", CARLA, "Walnut."), said("3", ANNA, "Oak."), said("4", BEN, "Fine.")];

describe("a blocked person's messages", () => {
  it("show as one line each, while everyone else's show as they are", async () => {
    const { text } = await rendered(MercbotTimeline, { me: "1", chat: KITCHEN, messages: MESSAGES });
    expect(text.match(/Message from someone you blocked/gu)?.length).toBe(2);
    expect([text.includes("Oak or walnut?"), text.includes("Fine."), text.includes("Walnut."), text.includes("Oak.")]).toEqual([false, false, true, true]);
    // Its Show says what it shows, for someone moving from button to button.
    const { html } = await rendered(MercbotTimeline, { me: "1", chat: KITCHEN, messages: MESSAGES });
    expect(buttonNamed(html, "Show")?.["aria-label"]).toBe("Show this message from someone you blocked");
  });

  it("show in full once the reader chooses Show for one, and that one only", async () => {
    const { text } = await rendered(MercbotTimeline, { me: "1", chat: KITCHEN, messages: MESSAGES }, (setup) => setup.showBlocked("1"));
    expect([text.includes("Oak or walnut?"), text.includes("Fine.")]).toEqual([true, false]);
  });
});
