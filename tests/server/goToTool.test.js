import assert from "node:assert/strict";
import test from "node:test";
import { buildAssistantTools } from "../../packages/bots/src/server/assistantTools.js";
import { buildPlaceActions, placeLookups } from "../../packages/bots/src/server/placeTools.js";

// manage's go_to (placeTools.js): Mercbot takes the person to a place by its name when they ask: a room, den or quiet
// corner they can open, an app of the home, a page of the bot's files, another of their homes. It changes nothing: a line
// for them alone in the chat they asked in ("Went to …", with an Open chip) and a nudge to their own pages, which open it
// only if they're still in that chat and not typing. A public room they aren't in is a line with Go in (opening joins it),
// and no nudge. What they can't open is refused in words. No model and no database: the tool is called as the model
// would call it, over stand-ins for what it reads.

const SEAT = Object.freeze({ id: "13", user_id: "12", chat_id: "14", workspace_id: "11" });
const ROOMS = Object.freeze({
  "launch party": { id: "21", title: "Launch party", kind: "private", place: { muted: false } },
  "book club": { id: "22", title: "Book club", kind: "public", place: null },
  penny: { id: "23", title: null, kind: "private", directBotId: "31", place: { muted: false } },
  anna: { id: "24", title: null, kind: "private", directPerson: { userId: "41" }, place: { muted: false } },
  "here and now": { id: "14", title: "Here and now", kind: "private", place: { muted: false } },
  twins: { error: "More than one room or chat is called \"Twins\"." }
});
const BOTS = Object.freeze({ max: { id: "32", name: "Max", archivedAt: null }, old: { id: "33", name: "Old", archivedAt: "2026-12-01" } });
const APPS = Object.freeze([
  { slug: "recipes", name: "Recipes", kind: "app" }, { slug: "budget", name: "Budget", kind: "app" }, { slug: "budget-2", name: "Budget", kind: "app" },
  { slug: "trips", name: "Trips", kind: "app" }
]);
const PEOPLE = Object.freeze({ ben: [{ id: "42", name: "Ben" }], me: [{ id: "12", name: "Me" }], sam: [{ id: "43", name: "Sam" }, { id: "44", name: "Sam" }] });

/** go_to over the stand-ins: its lines kept in `posted`, its nudges in `nudged`. */
function places() {
  const posted = [];
  const nudged = [];
  const look = {
    chat: async (name) => ROOMS[name.toLowerCase()] ?? null,
    here: async () => ROOMS["here and now"],
    bot: async (name) => BOTS[name.toLowerCase()] ?? null,
    people: async (name) => PEOPLE[name.toLowerCase()] ?? [],
    // The home's apps by name, any case, two at most (apps.js appsNamed): never every app.
    appsNamed: async (name) => APPS.filter((app) => app.name.toLowerCase() === name.toLowerCase()).slice(0, 2),
    homes: async () => [{ id: "11", slug: "turns", name: "Turns" }, { id: "51", slug: "smiths", name: "The Smiths" }],
    page: async (path) => (path === "/files/bot/Pages/invite.html"
      ? { path, botId: "13", chatId: "14" }
      : { error: "Give the path of one of the bot's HTML pages, from its card." }),
    manages: async () => false
  };
  const actions = buildPlaceActions({ seat: SEAT, post: async (messages) => posted.push(...messages), nudge: async (event) => nudged.push(event), look });
  const tools = buildAssistantTools({ call: { context: {} }, post: async () => {}, userId: "12", rooms: {}, tones: null, places: actions });
  return { goTo: (input) => tools.manage.execute({ action: "go_to", ...input }), posted, nudged, tools };
}

/** A line go_to posted, without its id, and whether a nudge with the same id went to the person's pages. */
function said(posted, nudged) {
  const [{ body: { line, ...body }, ...message }] = posted;
  assert.match(line, /^[0-9a-f-]{36}$/u);
  return { message: { ...message, body }, nudges: nudged.map(({ line: id, ...event }) => ({ ...event, sameLine: id === line })) };
}

test("go_to is one of manage's actions, and needs nothing but what the tool checks itself", () => {
  const { tools } = places();
  assert.equal(tools.manage.inputSchema.safeParse({ action: "go_to", name: "Launch party" }).success, true);
  assert.equal(tools.manage.inputSchema.safeParse({ action: "go_to", path: "/files/bot/Pages/invite.html", target: "page" }).success, true);
});

test("a room the person is in: a line for them in this chat, and a nudge to their own pages carrying it", async () => {
  const { goTo, posted, nudged } = places();
  assert.equal((await goTo({ name: "Launch party" })).status, "done");
  const open = { target: "chat", params: { chatId: "21" } };
  assert.deepEqual(said(posted, nudged), {
    message: { kind: "event", role: "bot", body: { text: "Went to “Launch party”", detail: "Went to “Launch party”", open, forUserId: "12" } },
    nudges: [{ type: "nudge", chatId: "14", open, sameLine: true }]
  });
});

test("a public room the person isn't in: a line with Go in for them to press, and no nudge", async () => {
  const { goTo, posted, nudged } = places();
  assert.equal((await goTo({ name: "Book club" })).status, "card shown");
  assert.deepEqual(said(posted, nudged), {
    message: {
      kind: "event",
      role: "bot",
      body: {
        text: "“Book club” is a public room you're not in",
        detail: "“Book club” is a public room you're not in",
        open: { target: "chat", params: { chatId: "22" }, label: "Go in" },
        forUserId: "12"
      }
    },
    nudges: []
  });
});

test("a den: the person's chat with the bot when there is one, else the bot's den by the bot", async () => {
  const chat = places();
  await chat.goTo({ name: "Penny" });
  assert.equal(chat.posted[0].body.text, "Went to your chat with Penny");
  assert.deepEqual(chat.posted[0].body.open, { target: "chat", params: { chatId: "23" } });
  const den = places();
  await den.goTo({ name: "Max", target: "den" });
  assert.equal(den.posted[0].body.text, "Went to Max's den");
  assert.deepEqual(den.nudged.map((event) => event.open), [{ target: "den", params: { botId: "32" } }]);
});

test("a quiet corner: the chat with the person when there is one, else one with someone of the home", async () => {
  const chat = places();
  await chat.goTo({ name: "Anna" });
  assert.equal(chat.posted[0].body.text, "Went to your quiet corner with Anna");
  const corner = places();
  await corner.goTo({ name: "Ben" });
  assert.deepEqual(corner.nudged.map((event) => event.open), [{ target: "quiet", params: { userId: "42" } }]);
});

test("an app, a page and another home, each by what names it", async () => {
  const app = places();
  await app.goTo({ name: "recipes" });
  assert.deepEqual(app.nudged.map((event) => [app.posted[0].body.text, event.open]), [["Went to the app “Recipes”", { target: "app", params: { slug: "recipes" } }]]);
  const page = places();
  await page.goTo({ path: "/files/bot/Pages/invite.html" });
  assert.deepEqual(page.nudged.map((event) => [page.posted[0].body.text, event.open]), [[
    "Went to the page invite.html", { target: "page", params: { path: "/files/bot/Pages/invite.html", botId: "13", chatId: "14" } }
  ]]);
  const home = places();
  await home.goTo({ name: "The Smiths", target: "home" });
  assert.deepEqual(home.nudged.map((event) => event.open), [{ target: "home", params: { slug: "smiths" } }]);
});

test("where the person is already, nothing is posted and nothing nudged", async () => {
  for (const input of [{ name: "Here and now" }, { name: "Turns", target: "home" }]) {
    const { goTo, posted, nudged } = places();
    assert.equal((await goTo(input)).status, "unchanged");
    assert.deepEqual([posted, nudged], [[], []]);
  }
});

test("what the person can't open, or can't be told apart, is refused in words, with nothing posted or nudged", async () => {
  const cases = [
    [{ name: "Secret room" }, "There's no room, bot, person, app or home called \"Secret room\" that the person can open. Say so."],
    [{ name: "Twins" }, "More than one room or chat is called \"Twins\"."],
    [{ name: "Old" }, "Old is archived: bring it back first (resume_bot), then go to its den."],
    [{ name: "Sam" }, "More than one person in this home is called \"Sam\". Ask which one they mean."],
    [{ name: "budget", target: "app" }, "More than one app is called \"budget\". Ask which one they mean."],
    [{ name: "Me", target: "quiet" }, "That's the person themselves."],
    [{ path: "/files/bot/notes.txt" }, "Give the path of one of the bot's HTML pages, from its card."],
    [{}, "Name the place in name: a room, a bot, a person, an app or a home."]
  ];
  for (const [input, error] of cases) {
    const { goTo, posted, nudged } = places();
    assert.deepEqual(await goTo(input), { error }, JSON.stringify(input));
    assert.deepEqual([posted, nudged], [[], []]);
  }
});

test("an app is looked up by its name in the query, as the model's reader sees the home's apps, never by reading every app", async () => {
  const asked = [];
  const call = { context: { permissions: [] } };
  const look = placeLookups({
    seat: SEAT, call, records: {}, place: {}, homesOf: async () => [], files: {}, roomChanges: { asPerson: async () => ({}), chats: {} },
    apps: {
      apps: {
        appsNamed: async (name, options) => (asked.push([name, options === call]), [{ slug: "recipes", name: "Recipes", kind: "app" }]),
        list: async () => assert.fail("every app was read")
      }
    }
  });
  assert.deepEqual(await look.appsNamed("Recipes"), [{ slug: "recipes", name: "Recipes", kind: "app" }]);
  assert.deepEqual(asked, [["Recipes", true]]);
});

test("a room is looked up as the person sees it: the chats they can open, read as them, none so named is no room", async () => {
  const asked = [];
  const person = { context: { permissions: [] } };
  const look = placeLookups({
    seat: SEAT,
    call: {},
    records: {},
    apps: {},
    place: {},
    homesOf: async () => [],
    files: {
      transfer: {
        chatNamed: async (name, caller, options) => {
          asked.push([name, caller, options]);
          if (name === "Nowhere") throw Object.assign(new Error("There's no room or chat called \"Nowhere\" here."), { statusCode: 404 });
          return "21";
        }
      }
    },
    roomChanges: { asPerson: async () => person, chats: { get: async (chatId, options) => ({ chat: { id: chatId, seenAs: options } }) } }
  });
  assert.deepEqual(await look.chat("Launch party"), { id: "21", seenAs: person });
  assert.equal(await look.chat("Nowhere"), null);
  assert.deepEqual(asked.map(([name, caller, options]) => [name, caller, options === person]), [["Launch party", { userId: "12" }, true], ["Nowhere", { userId: "12" }, true]]);
});
