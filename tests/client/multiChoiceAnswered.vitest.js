import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { buttonNamed, rendered, textOf } from "./ssrRendered.js";

// A question card that took several picks (MercbotTimeline.vue), once answered with Done (its answer the picks kept,
// botCards.js): it shows only the picks, each picked, and offers Done no more. Rendered as the server renders a page.
// The block list and the app cards are stand-ins.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const CHAT = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [{ userId: "1", name: "Anna Rossi" }], bots: [CHEF] };

beforeEach(() => setCurrentHome("rossi"));

/** Each option the card shows: its words, and whether it reads as picked. */
const options = (html) => [...html.matchAll(/<button[^>]*class="mb-choice__option[^"]*"[^>]*>([\s\S]*?)<\/button>/gu)]
  .map(([tag, inner]) => [textOf(inner), /aria-pressed="true"/u.test(tag) ? "picked" : "not picked"]);

describe("a question card picking several answers, once answered", () => {
  it("shows only the picks, each picked, with no Done", async () => {
    const answered = {
      id: "1", kind: "choice", role: "bot", authorUserId: null, authorBotId: "7", createdAt: "2026-11-22T10:00:00.000Z",
      body: { question: "Which days?", options: ["Monday", "Tuesday", "Wednesday"], multi: true, chosen: ["Wednesday", "Monday"] }
    };
    const { html } = await rendered(MercbotTimeline, { me: "1", chat: CHAT, messages: [answered] });
    expect([options(html), buttonNamed(html, "Done")]).toEqual([[["A Monday", "picked"], ["C Wednesday", "picked"]], null]);
  });
});
