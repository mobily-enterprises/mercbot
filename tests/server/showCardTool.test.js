import assert from "node:assert/strict";
import test from "node:test";
import { buildAssistantTools } from "../../packages/bots/src/server/assistantTools.js";
import { CARD_TARGETS, buildPlaceActions } from "../../packages/bots/src/server/placeTools.js";

// manage's show_card (placeTools.js): Mercbot opens a card on the person's page when they ask ("show me Penny's
// settings"), from a registry of cards, without changing anything: a line for them alone in the chat they asked in, its
// Open chip (`body.open: { target, params }`) opening the card again whenever it's pressed, and a nudge to their own
// pages, which open it only if they're still in that chat and not typing. What a card shows is filled in (an invitation's
// email, Find's words) and never sent. A card the person's role doesn't give them is refused in words, as Classic would.
// No model and no database: the tool is called as the model would call it, over stand-ins for what it reads.

const SEAT = Object.freeze({ id: "13", user_id: "12", chat_id: "14", workspace_id: "11" });

/** show_card for a member (or, with `manager`, an owner or admin): its lines kept in `posted`, its nudges in `nudged`. */
function cards({ manager = false } = {}) {
  const posted = [];
  const nudged = [];
  const look = {
    chat: async (name) => (name === "Launch party" ? { id: "21", title: "Launch party", place: {} } : null),
    here: async () => ({ id: "14", title: "Here", place: {} }),
    bot: async (name) => (name.toLowerCase() === "penny" ? { id: "31", name: "Penny", archivedAt: null } : null),
    people: async (name) => (name === "Ben" ? [{ id: "42", name: "Ben" }] : []),
    appsNamed: async () => [],
    homes: async () => [],
    page: async (path) => (path === "/files/bot/Pages/invite.html" ? { path, botId: "13", chatId: "14" } : { error: "Give the path of one of the bot's HTML pages, from its card." }),
    manages: async () => manager
  };
  const places = buildPlaceActions({ seat: SEAT, post: async (messages) => posted.push(...messages), nudge: async (event) => nudged.push(event), look });
  const tools = buildAssistantTools({ call: { context: {} }, post: async () => {}, userId: "12", rooms: {}, tones: null, places });
  return { show: (input) => tools.manage.execute({ action: "show_card", ...input }), posted, nudged, tools };
}

/** What one show_card opened: its line's words and Open chip, and the nudges, each with the line's own id. */
async function opened(input, options) {
  const { show, posted, nudged } = cards(options);
  const answer = await show(input);
  assert.equal(answer.status, "done", JSON.stringify(answer));
  assert.equal(posted.length, 1);
  const [{ kind, role, body }] = posted;
  assert.deepEqual({ kind, role, forUserId: body.forUserId, detail: body.detail }, { kind: "event", role: "bot", forUserId: "12", detail: body.text });
  assert.deepEqual(nudged, [{ type: "nudge", chatId: "14", open: body.open, line: body.line }]);
  return { text: body.text, open: body.open };
}

test("show_card is one of manage's actions and needs the card it opens", () => {
  const { tools } = cards();
  const check = (input) => tools.manage.inputSchema.safeParse(input);
  assert.equal(check({ action: "show_card", target: "people" }).success, true);
  assert.deepEqual(check({ action: "show_card" }).error.issues.map((issue) => issue.message), ["show_card needs target: the card to open."]);
});

test("each card of the registry opens with what it shows, on the person's page, from a line in the chat", async () => {
  const cases = [
    [{ target: "room" }, "Here's the card of this chat.", { target: "room", params: { chatId: "14" } }],
    [{ target: "room", room: "Launch party" }, "Here's the card of “Launch party”.", { target: "room", params: { chatId: "21" } }],
    [{ target: "files", room: "Launch party" }, "Here are the files of “Launch party”.", { target: "files", params: { chatId: "21" } }],
    [{ target: "bot", name: "penny" }, "Here's Penny's card.", { target: "bot", params: { botId: "31" } }],
    [{ target: "person", name: "Ben" }, "Here's Ben's card.", { target: "person", params: { userId: "42" } }],
    [{ target: "people" }, "Here are the home's people.", { target: "people", params: {} }],
    [{ target: "settings" }, "Here's Settings.", { target: "settings", params: {} }],
    [{ target: "settings:vault" }, "Here it is, in Settings.", { target: "settings", params: { section: "vault" } }],
    [{ target: "accounts" }, "Here are the connected accounts.", { target: "accounts", params: {} }],
    [{ target: "homes" }, "Here are your homes.", { target: "homes", params: {} }],
    [{ target: "apps" }, "Here are the home's apps.", { target: "apps", params: {} }],
    [{ target: "page:share", path: "/files/bot/Pages/invite.html" }, "Here's how invite.html is shared.",
      { target: "page:share", params: { path: "/files/bot/Pages/invite.html", botId: "13", chatId: "14" } }],
    [{ target: "page:versions", path: "/files/bot/Pages/invite.html" }, "Here are the versions of invite.html.",
      { target: "page:versions", params: { path: "/files/bot/Pages/invite.html", botId: "13", chatId: "14" } }],
    [{ target: "find", text: "tax receipts" }, "Here's Find, looking for “tax receipts”.", { target: "find", params: { query: "tax receipts" } }]
  ];
  for (const [input, text, open] of cases) assert.deepEqual(await opened(input), { text, open }, JSON.stringify(input));
});

test("the invitation card is an owner's or admin's, its email filled in and never sent", async () => {
  assert.deepEqual(await opened({ target: "invite", text: "ana@example.com" }, { manager: true }), {
    text: "Here's the invitation card: check it and press Send.",
    open: { target: "invite", params: { email: "ana@example.com" } }
  });
  const { show, posted, nudged } = cards();
  assert.deepEqual(await show({ target: "invite", text: "ana@example.com" }), { error: "Only the home's owners and admins invite people. Say so: nothing was opened." });
  assert.deepEqual([posted, nudged], [[], []]);
});

test("the setup cards (pick apps, pick your crew) are an owner's or admin's, and refused to a member", async () => {
  assert.deepEqual(await opened({ target: "setup" }, { manager: true }), {
    text: "Here are the setup cards: pick apps and bots for the home.",
    open: { target: "setup", params: {} }
  });
  const { show, posted, nudged } = cards();
  assert.deepEqual(await show({ target: "setup" }), { error: "Only the home's owners and admins add apps and bots. Say so: nothing was opened." });
  assert.deepEqual([posted, nudged], [[], []]);
});

test("a part of Settings for owners and admins alone opens for them and is refused to a member", async () => {
  assert.deepEqual((await opened({ target: "settings:main-bot" }, { manager: true })).open, { target: "settings", params: { section: "main-bot" } });
  const { show, posted } = cards();
  assert.deepEqual(await show({ target: "settings:main-bot" }), { error: "Only the home's owners and admins have that part of Settings. Say so: nothing was opened." });
  assert.deepEqual(posted, []);
});

test("what isn't there, or isn't a card, is refused in words, with nothing posted or nudged", async () => {
  const cases = [
    [{ target: "bot", name: "Nobody" }, "There's no bot called \"Nobody\" in this home."],
    [{ target: "person", name: "Zed" }, "Nobody called \"Zed\" is in this home."],
    [{ target: "room", room: "Secret" }, "There's no room or chat called \"Secret\" that the person can open."],
    [{ target: "invite", text: "not an address" }, "\"not an address\" isn't an email address."],
    [{ target: "page:share", path: "/files/bot/a.txt" }, "Give the path of one of the bot's HTML pages, from its card."],
    [{ target: "settings:billing" }, "Settings has no section billing. Its sections: general, computer, permissions, files, website, templates, main-bot, common-knowledge, recurring-tasks, vault, usage, link, about."],
    [{ target: "wallpaper" }, `show_card has no card wallpaper. The cards: ${Object.keys(CARD_TARGETS).join(", ")}.`]
  ];
  for (const [input, error] of cases) {
    const { show, posted, nudged } = cards({ manager: true });
    assert.deepEqual(await show(input), { error }, JSON.stringify(input));
    assert.deepEqual([posted, nudged], [[], []]);
  }
});
