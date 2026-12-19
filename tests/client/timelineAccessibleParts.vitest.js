import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { elements, rendered, textOf } from "./ssrRendered.js";

// A chat's timeline (MercbotTimeline.vue) as a screen reader finds its parts: each message an article (the time after a
// gap, the unread line and a time the server stamps only mark where messages fall), a speaker's name heading their run of messages, a question
// card a region named by its question, an answered card's choice pressed, a change's Before and After each a term with
// its text as the definition, the person reading marked where they're mentioned, a message's reactions one picture
// named with them all, a reply's quote a quotation, and a card to connect an app a region named for it. Rendered as the
// server renders a page; the block list and the app cards are stand-ins.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CHAT = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [ANNA, BEN], bots: [CHEF] };

let next = 0;
const at = (minute) => `2026-11-22T10:${String(minute).padStart(2, "0")}:00.000Z`;
const card = (kind, body, extra = {}) => ({ id: String(++next), kind, role: "bot", authorUserId: null, authorBotId: "7", body, createdAt: at(0), ...extra });
const fromBen = (body, extra = {}) => ({ id: String(++next), kind: "text", role: "user", authorUserId: "2", authorBotId: null, body, createdAt: at(0), ...extra });
const fromChef = (body, extra = {}) => card("text", body, extra);

beforeEach(() => setCurrentHome("rossi"));

/** The timeline for Anna (person 1), as the server renders it. */
const timeline = async (messages) => (await rendered(MercbotTimeline, { me: "1", chat: CHAT, messages })).html;

/** One item's part of the timeline, by its id. */
function item(html, id) {
  const start = html.indexOf(`data-message-id="${id}"`);
  const end = html.indexOf("data-message-id=", start + 1);
  return start === -1 ? "" : html.slice(start, end === -1 ? undefined : end);
}
/** The reactions' own element, whatever order its classes come in. */
const REACTIONS = /class="(?:[^"]* )?mb-reaction["\s]/u;
/** Each element of `tag` in some HTML: its attributes and its words. */
const each = (html, tag) => [...html.matchAll(new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gu"))]
  .map(([whole, , inside]) => ({ ...elements(whole, new RegExp(`^<${tag}\\b`, "u"))[0], words: textOf(inside) }));

describe("the timeline's items", () => {
  it("are each an article, but the time after a gap, the unread line and a time the server stamps", async () => {
    const first = fromBen({ text: "Oak or walnut?" }, { createdAt: at(0) });
    const later = fromChef({ text: "Walnut." }, { createdAt: at(30) });
    const stamped = card("timestamp", { at: at(31) }, { role: "system", authorBotId: null, createdAt: at(31) });
    const html = (await rendered(MercbotTimeline, { me: "1", chat: CHAT, messages: [first, later, stamped], unreadAfter: first.id })).html;
    const items = elements(html, /data-message-id=/u).map((entry) => [entry["data-message-id"], entry.role ?? null]);
    expect(items).toEqual([[first.id, "article"], [`new-${later.id}`, null], [`stamp-${later.id}`, null], [later.id, "article"], [stamped.id, null]]);
  });
});

describe("who speaks, in a chat of several", () => {
  it("heads each run of a speaker's messages with their name, at level 3", async () => {
    const html = await timeline([fromBen({ text: "Shall we keep the old tiles?" }), fromBen({ text: "They're Italian." }), fromChef({ text: "I can price new ones." })]);
    expect(each(html, "span").filter((entry) => entry.class === "mb-speaker").map((entry) => [entry.role, entry["aria-level"], entry.words]))
      .toEqual([["heading", "3", "Ben Rossi"], ["heading", "3", "Chef"]]);
  });
});

describe("a question card", () => {
  it("is a region named by its question", async () => {
    const asked = card("choice", { question: "Which wood?", options: ["Oak", "Walnut"] });
    const [section] = each(item(await timeline([asked]), asked.id), "section");
    expect([section["aria-label"], section.words.startsWith("Which wood?")]).toEqual(["Which wood?", true]);
  });

  it("once answered, shows its choice pressed", async () => {
    const asked = card("choice", { question: "Which wood?", options: ["Oak", "Walnut"], chosen: "Walnut" });
    const options = each(item(await timeline([asked]), asked.id), "button").map((entry) => [entry.words, entry["aria-pressed"], "disabled" in entry]);
    expect(options).toEqual([["B Walnut", "true", true]]);
  });

  it("gives a change's Before and After each as a term, its text as the definition", async () => {
    const change = card("choice", { question: "Shall I change my additions to this?", options: ["Go ahead", "No"], change: { before: "", after: "Be brief." } });
    const part = item(await timeline([change]), change.id);
    expect([each(part, "dt").map((entry) => entry.words), each(part, "dd").map((entry) => entry.words)])
      .toEqual([["Before", "After"], ["None", "Be brief."]]);
  });
});

describe("a message", () => {
  it("marks a mention of the person reading, and only theirs", async () => {
    const said = fromBen({ text: "<@person:1> and <@person:3>, oak?", mentionedPeople: [{ id: "1", name: "Anna Rossi" }, { id: "3", name: "Carla Bianchi" }] });
    const part = item(await timeline([said]), said.id);
    expect(each(part, "mark").map((entry) => entry.words)).toEqual(["@Anna Rossi"]);
  });

  it("names its reactions in one picture: each emoji, how many chose it past one, and the person's own", async () => {
    const said = fromChef({ text: "Booked for 8.", reactions: { "user:1": "👍", "user:2": "❤️", "bot:8": "❤️" } });
    const reactions = elements(item(await timeline([said]), said.id), REACTIONS);
    expect(reactions.map((entry) => [entry.role, entry["aria-label"]])).toEqual([["img", "Reactions: 👍 (yours), ❤️ 2"]]);
  });

  it("names a seen mark by who saw it", async () => {
    const said = fromBen({ text: "Is the oven on?", reactions: { "bot:7": "👀" } });
    const reactions = elements(item(await timeline([said]), said.id), REACTIONS);
    expect(reactions.map((entry) => entry["aria-label"])).toEqual(["Reactions: Seen by Chef"]);
  });

  it("quotes the message it replies to as a quotation", async () => {
    const said = fromBen({ text: "Yes, walnut.", replyTo: { id: "3", text: "Oak or walnut?" } });
    expect(each(item(await timeline([said]), said.id), "blockquote").map((entry) => entry.words)).toEqual(["Oak or walnut?"]);
  });

  it("quotes a reply stored before quotes were made plain with its mentions as words, never their markers", async () => {
    const said = fromBen({ text: "Yes.", replyTo: { id: "3", text: "<@person:9> oak or walnut, <@everyone>?" } });
    expect(each(item(await timeline([said]), said.id), "blockquote").map((entry) => entry.words)).toEqual(["@someone oak or walnut, @everyone?"]);
  });
});

describe("a card to connect an app", () => {
  it("is a region named for the app it connects", async () => {
    const asked = card("connect", { app: "Google Drive", plugin: { id: "google-drive", logo: "googledrive", color: "#4285F4", icon: "folder" }, subtitle: "Files in your Drive", footnote: "Mercbot asks only for what it needs.", status: "pending" });
    const [section] = each(item(await timeline([asked]), asked.id), "section");
    expect(section["aria-label"]).toBe("Connect Google Drive");
  });
});
