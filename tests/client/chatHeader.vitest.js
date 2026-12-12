import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { rendered, textOf } from "./ssrRendered.js";

// The open chat's header and composer (plan 4.4, 4.6): a private room's Invite and a public room's Invite a bot, neither
// in a direct chat (with a bot or a person), which says it's Private, only you and the other; and a public room the
// person isn't in opens with the composer, no Join, so writing there puts them in it. The timeline is a stand-in.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ name: "MercbotTimeline", setup: () => () => render("div", { "data-stub": "MercbotTimeline" }) }) };
});

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

/** The panel's HTML for `chat`, as Anna sees it, its apostrophes and quotes as written. */
async function panel(chat) {
  const props = { chat, messages: [], me: "1", homeName: "Rossi family", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };
  return (await rendered(MercbotChatPanel, props)).html;
}
// What a screen reader names: each aria-label, and each button named by its own words (Invite and Leave room say theirs).
const labels = (html) => [
  ...[...html.matchAll(/aria-label="([^"]*)"/gu)].map(([, label]) => label),
  ...[...html.matchAll(/<button\b(?![^>]*aria-label)[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inner]) => textOf(inner)).filter(Boolean)
];

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const room = (extra) => ({
  id: "9", kind: "public", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false,
  madeBy: "2", people: [ANNA, BEN], bots: [CHEF], ...extra
});

// Each test starts on a device that hasn't dismissed the public notice, as the preference starts; a test that has it
// dismissed says so, and the next starts afresh.
beforeEach(() => {
  shellPreferences.publicNoticeSeen = false;
});
afterEach(() => {
  shellPreferences.publicNoticeSeen = false;
});

describe("the chat's header", () => {
  it("offers Invite to a room's people, public or private, and Invite a bot to someone reading a public room", async () => {
    shellPreferences.publicNoticeSeen = true;
    expect(labels(await panel(room({ kind: "private" })))).toContain("Invite");
    const open = labels(await panel(room()));
    expect(open).toContain("Invite");
    expect(open).not.toContain("Invite a bot");
    const reading = labels(await panel(room({ visiting: true, people: [BEN] })));
    expect(reading).toContain("Invite a bot");
    expect(reading).not.toContain("Invite");
  });

  it("offers neither in a direct chat, with a bot or a person, which says it's private to the two of you", async () => {
    const withChef = await panel(room({ kind: "private", title: null, directBotId: "7", people: [ANNA] }));
    expect(labels(withChef).filter((label) => label.startsWith("Invite"))).toEqual([]);
    expect(labels(withChef)).toContain("Continue with others…");
    expect(textOf(withChef)).toContain("Private · only you and Chef");
    expect(textOf(withChef)).not.toContain("This room is public");
    const withBen = await panel(room({ kind: "private", title: null, directPerson: { userId: "2", name: "Ben Rossi" }, bots: [] }));
    expect(labels(withBen).filter((label) => label.startsWith("Invite") || label.startsWith("Continue"))).toEqual([]);
    expect(textOf(withBen)).toContain("Private · only you and Ben Rossi");
  });

  it("warns a room with no bot left that its routines won't run until a bot joins, and says nothing otherwise (D-197)", async () => {
    shellPreferences.publicNoticeSeen = true;
    expect(textOf(await panel(room({ bots: [], waitingRoutines: 2 })))).toContain(
      "2 routines here won't run: there's no bot in this chat. Add a bot and it takes them over, still paused."
    );
    expect(textOf(await panel(room({ bots: [], waitingRoutines: 1 })))).toContain(
      "1 routine here won't run: there's no bot in this chat. Add a bot and it takes it over, still paused."
    );
    expect(textOf(await panel(room({ waitingRoutines: 0 })))).not.toContain("won't run");
  });

  it("opens a public room the person isn't in with the composer, and no Join", async () => {
    const html = await panel(room({ visiting: true, people: [BEN] }));
    expect(labels(html)).toContain("Message Kitchen reno");
    expect(textOf(html)).not.toContain("Join");
    expect(textOf(html)).not.toContain("You're reading a public chat");
  });
});
