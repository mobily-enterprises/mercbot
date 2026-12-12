import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// Chat details' People (MercbotChatDetails.vue, plan 4.4): each person's button is named by their name alone, the person
// looking marked "(you)"; the initials beside it are drawn for the eye and hidden from a screen reader, which would
// otherwise hear them first. The routines and the parts other screens own are stand-ins.
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { routinesIn: async () => ({ routines: [] }) } }));
vi.mock("../../src/components/files/FileBrowser.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => ({ default: { render: () => null } }));
const { default: MercbotChatDetails } = await import("../../src/components/mercbot/MercbotChatDetails.vue");

const CHAT = {
  id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, archivedAt: null, leaderBotId: null, madeBy: "2",
  people: [{ userId: "1", name: "Ben Rossi" }, { userId: "2", name: "Anna Rossi" }], bots: []
};

/** A button's accessible name: its aria-label, else its words without what's hidden from a screen reader. */
const nameOf = ([attributes, inside]) => /aria-label="([^"]*)"/u.exec(attributes)?.[1]
  ?? textOf(inside.replace(/<(\w+)[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/\1>/gu, ""));

describe("Chat details' People", () => {
  it("names each person's button by their name alone, the person looking first as (you)", async () => {
    const { html } = await rendered(MercbotChatDetails, { chat: CHAT, me: "2", homeName: "Rossi family" });
    const people = html.slice(html.indexOf('aria-label="People"'), html.indexOf('aria-label="Bots"'));
    const members = [...people.matchAll(/<button([^>]*class="mb-chat-details__member"[^>]*)>([\s\S]*?)<\/button>/gu)].map(([, attributes, inside]) => nameOf([attributes, inside]));
    expect(members).toEqual(["Anna Rossi (you)", "Ben Rossi"]);
  });
});
