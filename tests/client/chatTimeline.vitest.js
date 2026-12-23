import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { authorOf, hasSeveral, initialsOf, mayReact, myReaction, reactionsOf } from "../../src/components/mercbot/messageAuthors.js";

// The app cards read the apps' routes as they show; none is in these chats.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
// A picture's address (serverAddress.js), "" while `links.waiting`: inside a phone app, until its signed link comes.
const links = vi.hoisted(() => ({ waiting: false }));
vi.mock("../../src/components/mercbot/serverAddress.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, serverAddress: (path) => (links.waiting ? "" : real.serverAddress(path)) };
});
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");
const { default: MercbotHandoverCard } = await import("../../src/components/mercbot/MercbotHandoverCard.vue");

// A chat's timeline (D-112, plan 4.4): who wrote what, by author; your own on the right, every other person's on the
// left with their name and initials, each bot's with its face and name; a card waiting for someone else says whom; and
// every file, screenshot, voice and computer address names the chat. Rendered as the server renders a page, with
// stand-ins for the browser's audio and the computer's stream, which only note the address they're given.
const opened = { audio: [], streams: [] };
beforeEach(() => {
  opened.audio = [];
  opened.streams = [];
  setCurrentHome("rossi");
  vi.stubGlobal("Audio", class {
    constructor(src) { opened.audio.push(src); }
    addEventListener() {}
    pause() {}
  });
  vi.stubGlobal("EventSource", class {
    constructor(url) { opened.streams.push(url); }
    addEventListener() {}
    close() {}
  });
});

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false, waitingTask: null };
const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const chatOf = (extra) => ({ id: "9", kind: "public", title: null, directBotId: null, people: [ANNA], bots: [CHEF], ...extra });
const DIRECT = chatOf({ directBotId: "7" });
const KITCHEN = chatOf({ title: "Kitchen reno", people: [ANNA, BEN], bots: [CHEF, SHOPPER] });

let next = 0;
const said = (author, text, extra = {}) => ({
  id: String(++next),
  kind: "text",
  role: author.userId ? "user" : author.botId ? "bot" : author.role,
  authorUserId: author.userId ?? null,
  authorBotId: author.botId ?? null,
  body: { text },
  createdAt: "2026-11-22T10:00:00.000Z",
  ...extra
});
const card = (kind, botId, body) => ({ id: String(++next), kind, role: "bot", authorUserId: null, authorBotId: botId, body, createdAt: "2026-11-22T10:00:00.000Z" });

/**
 * The timeline's HTML, its apostrophes and ampersands as written, without Vue's scoped-style marks. `drive` is given each
 * component as it renders (its instance), for what the browser's events would do to it first.
 */
async function timeline(props, drive = () => {}) {
  const app = createSSRApp({ render: () => h(MercbotTimeline, { me: "1", ...props }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ serverPrefetch() { drive(this.$); } });
  return (await renderToString(app)).replaceAll("&#39;", "'").replaceAll("&amp;", "&").replace(/ data-v-[0-9a-f]+/gu, "");
}

/** One message's part of the timeline. */
function item(html, message) {
  const start = html.indexOf(`data-message-id="${message.id}"`);
  const end = html.indexOf("data-message-id=", start + 1);
  return html.slice(start, end === -1 ? undefined : end);
}
const sideIn = (part) => /mb-message--(user|other|bot|system)/u.exec(part)?.[1];
const labelIn = (part) => /class="mb-speaker"[^>]*>([^<]*)</u.exec(part)?.[1] ?? null;
const initialsIn = (part) => /class="mb-speaker__initial"[^>]*>([^<]*)</u.exec(part)?.[1] ?? null;
/** The face beside a message, which the bot's colour fills, or null. */
const faceIn = (part) => (part.includes('class="mb-speaker__avatar"') ? part.slice(part.indexOf('class="mb-speaker__avatar"')) : null);

describe("a direct chat", () => {
  it("looks as a chat with one bot always has: your own on the right, the bot's on the left, no names", async () => {
    const mine = said(ANNA, "Oak or walnut?");
    const reply = said(CHEF, "Oak: walnut scratches.");
    const html = await timeline({ chat: DIRECT, messages: [mine, reply] });
    expect(hasSeveral(DIRECT)).toBe(false);
    expect([sideIn(item(html, mine)), sideIn(item(html, reply))]).toEqual(["user", "bot"]);
    expect(html).not.toContain('class="mb-speaker"');
    expect(html).not.toContain("mb-speaker__avatar");
    expect(html, "your bubbles keep the accent").not.toContain("mb-bubble--plain");
  });
});

describe("a chat with two people and two bots", () => {
  it("names each person and bot, with their initials or face, and keeps your own on the right, unnamed", async () => {
    const mine = said(ANNA, "Oak or walnut?");
    const ben = said(BEN, "Walnut, surely");
    const chef = said(CHEF, "For 12 people:");
    const chefAgain = said(CHEF, "here's the list.");
    const shopper = said(SHOPPER, "Ordered.");
    const html = await timeline({ chat: KITCHEN, messages: [mine, ben, chef, chefAgain, shopper] });
    expect(hasSeveral(KITCHEN)).toBe(true);

    expect([sideIn(item(html, mine)), labelIn(item(html, mine)), initialsIn(item(html, mine))]).toEqual(["user", null, null]);
    expect(item(html, mine), "your bubbles are plain, not one bot's colour").toContain("mb-bubble--plain");
    expect([sideIn(item(html, ben)), labelIn(item(html, ben)), initialsIn(item(html, ben))]).toEqual(["other", "Ben Rossi", "BR"]);
    // One bot's run: its name above the first, its face beside the last.
    expect([sideIn(item(html, chef)), labelIn(item(html, chef)), faceIn(item(html, chef))]).toEqual(["bot", "Chef", null]);
    expect(labelIn(item(html, chefAgain))).toBe(null);
    expect(faceIn(item(html, chefAgain))).toContain('fill="#E65100"');
    expect(labelIn(item(html, shopper))).toBe("Shopper");
    expect(faceIn(item(html, shopper))).toContain('fill="#2E7D32"');
  });

  it("puts the new divider above the first message you hadn't seen, another person's included, never your own", async () => {
    const read = said(CHEF, "Hello");
    const mine = said(ANNA, "Back in a bit");
    const ben = said(BEN, "Fine");
    const html = await timeline({ chat: KITCHEN, messages: [read, mine, ben], unreadAfter: read.id });
    const divider = html.indexOf('class="mb-timeline__new"');
    expect(divider).toBeGreaterThan(html.indexOf(`data-message-id="${mine.id}"`));
    expect(divider).toBeLessThan(html.indexOf(`data-message-id="${ben.id}"`));
  });
});

describe("an author who has left", () => {
  const people = [{ id: "1", name: "Anna Rossi" }, { id: "3", name: "Carla Bianchi" }];
  const bots = [{ id: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archivedAt: null }];

  it("keeps the name the home gives them, or reads Someone once they've left the home too", async () => {
    const carla = said({ userId: "3" }, "I'll bring the wine");
    const gone = said({ userId: "4" }, "Bye all");
    const shopper = said({ botId: "8" }, "Ordered.");
    const lost = said({ botId: "12" }, "Done.");
    const deleted = said({ role: "bot" }, "Still here.");
    const html = await timeline({ chat: DIRECT, people, bots, messages: [carla, gone, shopper, lost, deleted] });
    // Even in a direct chat, an author no longer in it is named.
    expect([labelIn(item(html, carla)), initialsIn(item(html, carla)), sideIn(item(html, carla))]).toEqual(["Carla Bianchi", "CB", "other"]);
    expect([labelIn(item(html, gone)), initialsIn(item(html, gone))]).toEqual(["Someone", "?"]);
    expect([labelIn(item(html, shopper)), sideIn(item(html, shopper))]).toEqual(["Shopper", "bot"]);
    expect(faceIn(item(html, shopper))).toContain('fill="#2E7D32"');
    expect([labelIn(item(html, lost)), labelIn(item(html, deleted))]).toEqual(["Someone", "Someone"]);
  });

  it("keeps the name a message was written under once its author has gone, the current name while they're known (R2)", async () => {
    const written = (author, text, authorName) => said(author, text, { body: { text, authorName } });
    const renamed = written({ userId: "3" }, "Wine's in the fridge", "Carla B.");
    const left = written({ userId: "4" }, "Bye all", "Dario Neri");
    const removed = written({ role: "user" }, "Thanks!", "Elena Russo");
    const lost = written({ botId: "12" }, "Done.", "Planner");
    const html = await timeline({ chat: DIRECT, people, bots, messages: [renamed, left, removed, lost] });
    expect(labelIn(item(html, renamed))).toBe("Carla Bianchi");
    expect([labelIn(item(html, left)), initialsIn(item(html, left))]).toEqual(["Dario Neri", "DN"]);
    expect([labelIn(item(html, removed)), initialsIn(item(html, removed))]).toEqual(["Elena Russo", "ER"]);
    expect(labelIn(item(html, lost))).toBe("Planner");
  });

  it("is told apart from the chat's members by the author's id alone", () => {
    expect(authorOf(said(BEN, "x"), { chat: KITCHEN, me: "1" })).toMatchObject({ key: "person-2", name: "Ben Rossi", member: true, mine: false });
    expect(authorOf(said(ANNA, "x"), { chat: KITCHEN, me: "1" })).toMatchObject({ key: "person-1", mine: true });
    expect(authorOf({ role: "system", authorUserId: null, authorBotId: null }, { chat: KITCHEN }), "Mercbot's own line").toBe(null);
    expect([initialsOf("Anna Rossi"), initialsOf("Ben"), initialsOf("")]).toEqual(["AR", "BE", "?"]);
  });
});

describe("a bot asked by another bot of the chat", () => {
  const bots = [{ id: "12", name: "Learner", color: "#6A1B9A", shape: "cloud", archivedAt: null }];
  const askedBy = (botId, name) => ({ body: { text: "I've sent it.", authorName: "Learner", askedBy: { botId, name } } });

  it("names an asked bot not in the chat as asked by the bot that asked it, under its current name", async () => {
    const asked = said({ botId: "12" }, "I've sent it.", askedBy("7", "Old Chef"));
    const html = await timeline({ chat: DIRECT, bots, messages: [said(ANNA, "Ask Learner"), asked] });
    expect([labelIn(item(html, asked)), sideIn(item(html, asked))]).toEqual(["Learner, asked by Chef", "bot"]);
    expect(faceIn(item(html, asked)), "with its own face").toContain('fill="#6A1B9A"');
  });

  it("keeps the asking bot's name it was written under once that bot has gone", () => {
    const asked = said({ botId: "12" }, "I've sent it.", askedBy("99", "Scout"));
    expect(authorOf(asked, { chat: DIRECT, bots }).name).toBe("Learner, asked by Scout");
  });

  it("names a bot that has since joined the chat as itself alone", () => {
    const joined = chatOf({ bots: [CHEF, { chatBotId: "120", botId: "12", name: "Learner", color: "#6A1B9A", shape: "cloud", archived: false, waitingTask: null }] });
    const asked = said({ botId: "12" }, "I've sent it.", askedBy("7", "Chef"));
    expect(authorOf(asked, { chat: joined, bots }).name).toBe("Learner");
  });
});

describe("reactions, one per person and per bot (user:<id>, bot:<id>)", () => {
  /** Each reaction shown on a message: its emoji, its count when more than one chose it, and "mine" for your own. */
  const reactionsIn = (part) => [...part.replace(/<!--.*?-->/gu, "").matchAll(/<span class="([^"]*)"[^>]*>([^<]*)(?:<span class="mb-reaction__count"[^>]*>(\d+)<)?/gu)]
    .map(([, classes, emoji, count]) => ({ classes: classes.split(" "), emoji, count }))
    .filter(({ classes }) => classes.includes("mb-reaction__one"))
    .map(({ classes, emoji, count }) => `${emoji.trim()}${count ? ` ${count}` : ""}${classes.includes("mb-reaction__one--mine") ? " mine" : ""}`);
  const reactButtonIn = (part) => part.includes('aria-label="React"');

  it("show everyone's, people's and bots', each emoji once with how many, your own marked, never someone else's as yours", async () => {
    const answer = said({ botId: "7" }, "Booked for 8.", { body: { text: "Booked for 8.", reactions: { "user:1": "👍", "user:2": "🎉" } } });
    const ask = said({ userId: "2" }, "Table for two?", { body: { text: "Table for two?", reactions: { "bot:7": "❤️", "bot:8": "❤️", "user:1": "👍" } } });
    const other = said({ botId: "8" }, "Done.", { body: { text: "Done.", reactions: { "user:2": "🙏" } } });
    const plain = said({ botId: "7" }, "Noted.");
    const html = await timeline({ chat: KITCHEN, messages: [answer, ask, other, plain] });
    expect(reactionsIn(item(html, answer))).toEqual(["👍 mine", "🎉"]);
    expect(reactionsIn(item(html, ask))).toEqual(["❤️ 2", "👍 mine"]);
    expect(reactionsIn(item(html, other)), "Ben's, not Anna's").toEqual(["🙏"]);
    expect(reactionsIn(item(html, plain))).toEqual([]);
    // The React menu marks your own as chosen, and choosing it again takes it off.
    expect([myReaction(answer, "1"), myReaction(answer, "2"), myReaction(answer, "")]).toEqual(["👍", "🎉", null]);
    expect(reactionsOf(ask, "2")).toEqual([{ emoji: "❤️", count: 2, mine: false }, { emoji: "👍", count: 1, mine: false }]);
  });

  it("are offered on a bot's message and on another person's, never on your own or Mercbot's lines (D-114)", async () => {
    const answer = said({ botId: "7" }, "Booked for 8.");
    const bens = said({ userId: "2" }, "Table for two?");
    const mine = said({ userId: "1" }, "Yes please.");
    const line = said({ role: "system" }, "Ben joined.", { kind: "event" });
    const html = await timeline({ chat: KITCHEN, messages: [answer, bens, mine, line] });
    expect(item(html, line), "Mercbot's line is drawn").toContain("Ben joined.");
    expect([answer, bens, mine, line].map((message) => reactButtonIn(item(html, message)))).toEqual([true, true, false, false]);
    expect([answer, bens, mine, line].map((message) => mayReact(message, "1"))).toEqual([true, true, false, false]);
  });
});

describe("a room's start line and a bot's window line", () => {
  it("draws each as a small centred line, the start line's author's own (room_started) and the window's Mercbot's (bot_window)", async () => {
    const started = said({ userId: "1" }, "", { kind: "event", role: "user", body: { event: "room_started", text: "Anna Rossi started this room." } });
    const windowLine = said({ role: "system" }, "", {
      kind: "event", body: { event: "bot_window", text: "Chef joined. It reads the last 30 messages; ask it to read further back." }
    });
    const html = await timeline({ chat: KITCHEN, messages: [started, windowLine] });
    for (const [message, words] of [[started, "Anna Rossi started this room."], [windowLine, "Chef joined. It reads the last 30 messages; ask it to read further back."]]) {
      const part = item(html, message);
      const centred = /<p class="mb-timeline__centred"[^>]*>([\s\S]*?)<\/p>/u.exec(part)?.[1] ?? "";
      expect(centred.replace(/<!--[\s\S]*?-->/gu, "").trim()).toBe(words);
      expect(sideIn(part), "not a message on either side").toBeUndefined();
    }
  });
});

describe("a card waiting for someone else", () => {
  const forBen = { for: { id: "2", name: "Ben" } };

  it("says whom it waits for, and only they answer it", async () => {
    const choice = card("choice", "7", { question: "Which wood?", options: ["Oak", "Walnut"], ...forBen });
    const form = card("secure_form", "7", { site: "ikea.com", form: "login", status: "pending", ...forBen });
    const draft = card("draft", "7", { to: "joe@example.com", text: "Hi Joe", status: "pending", ...forBen });
    const messages = [choice, form, draft];
    const html = await timeline({ chat: KITCHEN, messages });
    expect(item(html, choice)).toContain("Waiting for Ben's OK");
    expect(item(html, choice)).not.toContain("mb-choice__option");
    expect(item(html, form)).toContain("Waiting for Ben");
    expect(item(html, form)).not.toContain(">Open<");
    expect(item(html, draft)).toContain("Waiting for Ben to send or discard it");

    const bens = await timeline({ chat: KITCHEN, messages, me: "2" });
    expect(item(bens, choice)).not.toContain("Waiting for");
    expect(item(bens, choice)).toContain("Walnut");
    expect(item(bens, form)).toContain(">Open<");
  });

  it("names the chat's computer, which anyone in the chat may still take over (D16, D-197)", async () => {
    const handover = card("handover", "7", { status: "pending", task: "Sign in to the bank", ...forBen });
    const html = await timeline({ chat: KITCHEN, messages: [handover] });
    const part = item(html, handover);
    expect(part).toContain("This chat's computer");
    expect(part).toContain("Ben's turn");
    expect(part).toContain("Waiting for Ben");
    expect(part).toContain("Take over");
    expect(part).not.toContain("I'm done");
    const bens = item(await timeline({ chat: KITCHEN, messages: [handover], me: "2" }), handover);
    expect([bens.includes("Your turn"), bens.includes("I'm done"), bens.includes("Take over")]).toEqual([true, true, true]);
  });
});

describe("every address in a chat", () => {
  it("names the chat, the bot whose files they are, and the chat's computer for screenshots and its screen", async () => {
    const picture = said(ANNA, "", { body: { text: "", attachments: [{ name: "cat.png", type: "image/png", size: 3, path: "/files/chat/Uploads/cat.png" }] } });
    const pictures = card("pictures", "7", { images: [{ path: "/files/chat/Pictures/menu.png", title: "Menu", caption: "The menu" }] });
    const chart = card("chart", "8", { path: "/files/bot/Charts/costs.png", title: "Costs", caption: "Costs" });
    const shots = card("screenshots", "7", { images: [{ name: "shot-1.png", caption: "The page" }] });
    const voice = card("voice", "8", { path: "/files/chat/Voice/memo.webm", seconds: 4, waveform: [0.5], words: "Hello" });
    const handover = card("handover", "7", { status: "pending", task: "Sign in", screenshot: "turn.png" });
    const html = await timeline({ chat: KITCHEN, messages: [picture, pictures, chart, shots, voice, handover] });

    expect(item(html, picture)).toContain('src="/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FUploads%2Fcat.png&chat=9"');
    expect(item(html, pictures)).toContain('src="/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FPictures%2Fmenu.png&chat=9&bot=7"');
    expect(item(html, chart)).toContain('src="/api/w/rossi/files/content?path=%2Ffiles%2Fbot%2FCharts%2Fcosts.png&chat=9&bot=8"');
    expect(item(html, shots)).toContain('src="/api/w/rossi/chats/9/computer/screenshots/shot-1.png"');
    expect(opened.audio).toEqual(["/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FVoice%2Fmemo.webm&chat=9&bot=8"]);
    expect(item(html, handover)).toContain('src="/api/w/rossi/chats/9/computer/screenshots/turn.png"');
    expect(opened.streams).toEqual(["/api/w/rossi/chats/9/computer/stream"]);
  });
});

describe("a team's introduction (D-109)", () => {
  it("names each bot a team just added with a Message button for its direct chat", async () => {
    const intro = said(CHEF, "Your team's here: Shopper and Planner. Start a chat with one of them whenever you like.", {
      body: {
        text: "Your team's here: Shopper and Planner. Start a chat with one of them whenever you like.",
        team: [
          { botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm" },
          { botId: "11", name: "Planner", color: "#1565C0", shape: "cloud" }
        ]
      }
    });
    const part = item(await timeline({ chat: DIRECT, messages: [intro] }), intro);
    expect(part).toContain('aria-label="Message Shopper"');
    expect(part).toContain('aria-label="Message Planner"');
    expect(part.match(/class="mb-bubble__team-member"/gu)).toHaveLength(2);
  });
});

describe("a bot's start_room card (D-122)", () => {
  const room = {
    title: "Cats database",
    kind: "private",
    bots: [{ id: "7", name: "Chef" }, { id: "8", name: "Shopper" }],
    people: [{ id: "1", name: "Anna Rossi" }, { id: "2", name: "Ben Rossi" }],
    brief: "Shopper, please build a database of Anna's cats."
  };
  const proposal = (extra = {}) => card("choice", "7", {
    purpose: "approval",
    question: "Start the private room \"Cats database\" with you, Ben Rossi, Chef and Shopper?",
    options: ["Go ahead", "Don't do it"],
    multi: false,
    chosen: null,
    for: { id: "1", name: "Anna Rossi" },
    action: { id: "start_room", args: room },
    ...extra
  });

  it("shows the room's name, Private, everyone in it with their face or initials, the brief and the answers", async () => {
    const open = proposal();
    const part = item(await timeline({ chat: KITCHEN, messages: [open], bots: [CHEF, SHOPPER].map((bot) => ({ id: bot.botId, name: bot.name, color: bot.color, shape: bot.shape })) }), open);
    expect(part).toContain("Cats database");
    expect(part).toMatch(/mb-room-card__kind[^>]*>[\s\S]*?Private/u);
    expect(part).toMatch(/mb-room-card__initials[^>]*>AR</u);
    expect(part).toMatch(/mb-room-card__initials[^>]*>BR</u);
    expect(part).toContain("Shopper");
    expect(part).toContain("Shopper, please build a database of Anna's cats.");
    expect(part).toContain("Go ahead");
    expect(part).not.toContain("Open the room");
  });

  it("once started, links to the room; a public one says Public", async () => {
    const started = proposal({ chosen: "Go ahead", done: { chatId: "42" }, action: { id: "start_room", args: { ...room, kind: "public" } } });
    const part = item(await timeline({ chat: KITCHEN, messages: [started] }), started);
    expect(part).toMatch(/mb-room-card__kind[^>]*>[\s\S]*?Public/u);
    expect(part).toContain("Open the room");
  });
});

// A bot's GitHub card (D-128): the repository it asks to use and what its commands may do there; only the person it
// asks answers it or chooses another of theirs, and once answered it offers none.
describe("a bot's GitHub card", () => {
  const github = (extra = {}) => card("choice", "7", {
    purpose: "github-repo",
    question: "Let Chef use ben/site?",
    subline: "It can read it, push branches and open pull requests there, as Mercbot's GitHub App, in its commands.",
    options: ["Just this task", "Always for this bot", "No"],
    multi: false,
    chosen: null,
    repository: { id: "101", fullName: "ben/site", private: true, write: true },
    for: { id: "2", name: "Ben" },
    ...extra
  });

  it("names the repository and what it may do there, and only the person it asks answers it or chooses another", async () => {
    const asked = github();
    const annas = item(await timeline({ chat: KITCHEN, messages: [asked] }), asked);
    expect(annas).toContain("Let Chef use ben/site?");
    expect(annas).toContain("Private · can push");
    expect(annas).toContain("Waiting for Ben's OK");
    expect(annas).not.toContain("mb-choice__option");
    expect(annas).not.toContain("Choose another repository");

    const bens = item(await timeline({ chat: KITCHEN, messages: [asked], me: "2" }), asked);
    expect(bens).not.toContain("Waiting for");
    expect([...bens.matchAll(/<span[^>]*>(Just this task|Always for this bot|No)<\/span>/gu)].map((found) => found[1])).toEqual(["Just this task", "Always for this bot", "No"]);
    expect(bens).toContain("Choose another repository");
  });

  it("once answered, keeps what was chosen and offers no other repository", async () => {
    const answered = github({ chosen: "Always for this bot" });
    const part = item(await timeline({ chat: KITCHEN, messages: [answered], me: "2" }), answered);
    expect(part).toContain("Always for this bot");
    expect(part).not.toContain("Just this task");
    expect(part).not.toContain("Choose another repository");
  });
});

describe("a bot's reply's mentions", () => {
  // A mention marker the reply puts where markup's attributes are (a link's title) stays words there: the chips that
  // stand for mentions go only into the reply's text, so a reply never adds attributes or elements of its own choosing.
  it("are chips in the text and stay words inside a link's title", async () => {
    const text = 'Ask <@everyone>: see [docs](https://example.com/a "<@everyone> <@bot:7>").';
    const reply = said(CHEF, text, { body: { text, mentions: [{ id: "7", name: "Chef", color: "#E65100" }] } });
    const part = item(await timeline({ chat: KITCHEN, messages: [reply] }), reply);
    const rich = /<div class="mb-rich"[^>]*>(.*?)<\/div>/su.exec(part)?.[1];
    expect(rich).toBe(
      '<p>Ask <span class="mb-mention-chip">everyone</span>: see ' +
        '<a href="https://example.com/a" title="&lt;@everyone&gt; &lt;@bot:7&gt;" target="_blank" rel="noopener noreferrer" class="mb-link">docs</a>.</p>\n'
    );
  });
});

// A screenshot whose picture didn't load (the computer gone, the file cleared) says so in its tile, never a blank grey
// box that opens a blank lightbox; the others in its message stay as they are.
describe("a screenshot that couldn't load", () => {
  it("shows a tile that says it couldn't load, with its caption, in place of the picture", async () => {
    const shots = card("screenshots", "7", { images: [{ name: "shot-1.png", caption: "The page" }, { name: "shot-2.png", caption: "The form" }] });
    // The browser's error event for the first picture, as its <img> would send it.
    const failed = (instance) => { if (instance.type === MercbotTimeline) instance.setupState.shotFailed("shot-1.png"); };
    const part = item(await timeline({ chat: KITCHEN, messages: [shots] }, failed), shots);
    expect(part).toMatch(/<div class="mb-shot mb-shot--failed" role="img" aria-label="Screenshot that couldn't load: The page"[^>]*>[\s\S]*<span class="mb-shot__failed">This screenshot couldn't load\.<\/span><\/div>/u);
    expect(part).not.toContain("shot-1.png");
    expect(part).toContain('aria-label="Open screenshot: The form"');
    expect(part).toContain('src="/api/w/rossi/chats/9/computer/screenshots/shot-2.png"');
  });
});

// A picture a bot drew, a chart, an image attached to a message and the computer's screen on a "Your turn" card whose
// picture didn't load say so in their tile, at the tile's size, never a blank box that opens a blank lightbox; the
// picture's name stays its text alternative.
describe("a picture that couldn't load", () => {
  /** The timeline's HTML after the browser's error event for each address in `failed`, as its <img> would send it. */
  function failing(messages, failed, component = MercbotTimeline, call = "pictureFailed") {
    return timeline({ chat: KITCHEN, messages }, (instance) => { if (instance.type === component) for (const src of failed) instance.setupState[call](src); });
  }
  const MENU = "/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FPictures%2Fmenu.png&chat=9&bot=7";
  const CAKE = "/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FPictures%2Fcake.png&chat=9&bot=7";

  it("is a bot's drawn picture: its tile says it couldn't load, with its caption, and opens nothing; the others stay", async () => {
    const pictures = card("pictures", "7", { images: [
      { path: "/files/chat/Pictures/menu.png", title: "Menu", caption: "The menu" },
      { path: "/files/chat/Pictures/cake.png", title: "Cake", caption: "The cake" }
    ] });
    const part = item(await failing([pictures], [MENU]), pictures);
    expect(part).toMatch(/<div class="mb-pictures__open mb-picture-failed" role="img" aria-label="Picture that couldn't load: The menu"><i[^>]*aria-hidden="true"[^>]*><svg[^>]*><path[^>]*><\/path><\/svg><\/i><span class="mb-picture-failed__words">This picture couldn't load\.<\/span><\/div>/u);
    expect(part).not.toContain(`src="${MENU}"`);
    expect(part).not.toContain('aria-label="Open picture: Menu"');
    expect(part).toContain('aria-label="Open picture: Cake"');
    expect(part).toContain(`src="${CAKE}"`);
  });

  it("is a chart: its tile says it couldn't load, with its caption, and opens nothing", async () => {
    const chart = card("chart", "8", { path: "/files/bot/Charts/costs.png", title: "Costs", caption: "Costs by month" });
    const part = item(await failing([chart], ["/api/w/rossi/files/content?path=%2Ffiles%2Fbot%2FCharts%2Fcosts.png&chat=9&bot=8"]), chart);
    expect(part).toMatch(/<div class="mb-chart__open mb-chart__open--failed mb-picture-failed" role="img" aria-label="Chart that couldn't load: Costs by month"><i[^>]*aria-hidden="true"[^>]*><svg[^>]*><path[^>]*><\/path><\/svg><\/i><span class="mb-picture-failed__words">This chart couldn't load\.<\/span><\/div>/u);
    expect(part).not.toContain("<img");
    expect(part).not.toContain("Open chart");
  });

  it("is an image attached to a message: its tile says it couldn't load, with the image's name; the message's words stay", async () => {
    const sent = said(ANNA, "Our cat", { body: { text: "Our cat", attachments: [{ name: "cat.png", type: "image/png", size: 3, path: "/files/chat/Uploads/cat.png" }] } });
    const part = item(await failing([sent], ["/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2FUploads%2Fcat.png&chat=9"]), sent);
    expect(part).toMatch(/<span class="mb-bubble__frame"><span class="mb-bubble__picture mb-bubble__picture--failed mb-picture-failed" role="img" aria-label="Image that couldn't load: cat\.png"><i[^>]*aria-hidden="true"[^>]*><svg[^>]*><path[^>]*><\/path><\/svg><\/i><span class="mb-picture-failed__words">This image couldn't load\.<\/span><\/span><\/span>/u);
    expect(part).not.toContain("<img");
    expect(part.replace(/<!--[\s\S]*?-->/gu, "")).toContain('<p class="mb-bubble__text">Our cat</p>');
  });

  it("is the computer's screen on a Your turn card: its screen says it couldn't load, and the card's buttons stay", async () => {
    const handover = card("handover", "7", { status: "pending", task: "Sign in", screenshot: "turn.png" });
    const part = item(await failing([handover], ["/api/w/rossi/chats/9/computer/screenshots/turn.png"], MercbotHandoverCard, "screenFailed"), handover);
    expect(part).toMatch(/<div class="mb-handover__screen"><p class="mb-handover__failed mb-picture-failed"><i[^>]*aria-hidden="true"[^>]*><svg[^>]*><path[^>]*><\/path><\/svg><\/i><span class="mb-picture-failed__words">This screenshot couldn't load\.<\/span><\/p><\/div>/u);
    expect(part).not.toContain("<img");
    expect(part).toContain("I'm done");
    expect(part).toContain("Take over");
  });
});

// Inside a phone app a picture's address is "" until its signed link comes (serverAddress.js): the timeline draws no
// picture with no address meanwhile, which the browser would count as one that couldn't load (a screenshot's tile would
// then say so for good), and says nothing failed.
describe("pictures whose links are still asked for", () => {
  afterEach(() => { links.waiting = false; });

  it("draws no picture with no address, and no tile saying one couldn't load", async () => {
    links.waiting = true;
    const sent = said(ANNA, "Our cat", { body: { text: "Our cat", attachments: [{ name: "cat.png", type: "image/png", size: 3, path: "/files/chat/Uploads/cat.png" }] } });
    const shots = card("screenshots", "7", { images: [{ name: "shot-1.png", caption: "The page" }] });
    const pictures = card("pictures", "7", { images: [{ path: "/files/chat/Pictures/menu.png", title: "Menu", caption: "The menu" }] });
    const chart = card("chart", "8", { path: "/files/bot/Charts/costs.png", title: "Costs", caption: "Costs by month" });
    const html = await timeline({ chat: KITCHEN, messages: [sent, shots, pictures, chart] });
    expect([...html.matchAll(/<img\b[^>]*>/gu)].map(([tag]) => tag).filter((tag) => !/\ssrc="[^"]+"/u.test(tag))).toEqual([]);
    expect(html).not.toContain("couldn't load");
    expect([item(html, shots), item(html, pictures), item(html, chart)].map((part) => /aria-label="Open (screenshot|picture|chart): /u.test(part))).toEqual([true, true, true]);
  });
});

// A file sent with a message opens to look at (D-114, 2026-12-07; the owner: "The attachment needs to be clickable to
// see a preview."): a picture and any other file are each a button, "Preview <name>", opening the file viewer (the one
// a bot's files and Home files open in) from the chat's folder.
describe("a file sent with a message", () => {
  const SENT = [
    { name: "WoDC7 Freo poster - for sharing.jpg", type: "image/jpeg", size: 510976, path: "/files/chat/Uploads/WoDC7 Freo poster - for sharing.jpg" },
    { name: "notes.zip", type: "application/zip", size: 2048, path: "/files/chat/Uploads/notes.zip" }
  ];

  it("is a button named Preview and its name, a picture's holding the picture", async () => {
    const sent = said(ANNA, "The poster", { body: { text: "The poster", attachments: SENT } });
    const part = item(await timeline({ chat: KITCHEN, messages: [sent] }), sent);
    const inside = (name) => part.match(new RegExp(`<button[^>]*aria-label="Preview ${name}"[^>]*>([\\s\\S]*?)</button>`, "u"))?.[1] ?? null;
    expect([/<img[^>]*class="mb-bubble__picture"/u.test(inside("WoDC7 Freo poster - for sharing\\.jpg") || ""), inside("notes\\.zip")?.includes("notes.zip")]).toEqual([true, true]);
  });

  it("opens in the file viewer, named by the file", async () => {
    const sent = said(ANNA, "The poster", { body: { text: "The poster", attachments: SENT } });
    const html = await timeline({ chat: KITCHEN, messages: [sent] }, (instance) => {
      if (instance.type === MercbotTimeline) instance.setupState.preview(sent, SENT[0]);
    });
    expect(html.match(/<div[^>]*class="[^"]*mb-viewer\b[^"]*"[^>]*aria-label="([^"]*)"/u)?.[1]).toBe("WoDC7 Freo poster - for sharing.jpg");
  });
});

// The apps tour points at the question its bot is asking (D-278, `data-tour="question"`): the newest the reader can answer.
describe("the question the apps tour points at", () => {
  const tourMarks = (html) => [...html.matchAll(/data-message-id="(\d+)"/gu)].map((found) => found[1])
    .filter((id) => item(html, { id }).includes('data-tour="question"'));

  it("is the newest open question, when several are on screen", async () => {
    const older = card("choice", "7", { question: "Which wood?", options: ["Oak", "Walnut"] });
    const newer = card("choice", "7", { question: "Which colour?", options: ["Red", "Blue"] });
    const html = await timeline({ chat: DIRECT, messages: [older, said(ANNA, "Hmm"), newer] });
    expect(tourMarks(html)).toEqual([newer.id]);
  });

  it("is never a question answered, nor one waiting for someone else", async () => {
    const forBen = card("choice", "7", { question: "Which wood?", options: ["Oak", "Walnut"], for: { id: "2", name: "Ben" } });
    const answered = card("choice", "7", { question: "Which colour?", options: ["Red", "Blue"], chosen: "Red" });
    const html = await timeline({ chat: KITCHEN, messages: [forBen, answered] });
    expect(tourMarks(html)).toEqual([]);
  });
});
