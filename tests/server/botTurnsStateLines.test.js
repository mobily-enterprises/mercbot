import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { PICTURE_LIMIT } from "../../packages/bots/src/server/botAgent.js";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { fileReads } from "../support/fileReads.mjs";

// The Current state note's lines that say how things are only when they are so (botTurns.js currentState, D-14): the
// chat's computer not started or in a person's hands, a hand-over or secure form waiting, a chat with no leader, the
// everyone chat, a bot alone in its chat, what the home switched off, a private chat's folders, whose each connected
// account is, accounts waiting for a sign-in, recent files that can't be listed, and a chat for an app with its live version and draft. And the pictures
// a turn loads for the model (withPictures): one over PICTURE_LIMIT stays a note. Every read is a stand-in answering as
// the records, the computer, the files and the apps do.

// Juno (bot 7) leading the public chat "Trip" (3), its seat there 30, working for Ada (10).
const SEAT = Object.freeze({
  id: "7",
  name: "Juno",
  workspace_id: "1",
  user_id: "10",
  chat_id: "3",
  chat_bot_id: "30",
  reads_from_message_id: null,
  waiting_task: null,
  chat: Object.freeze({ id: "3", kind: "public", title: "Trip", everyone: false, direct_bot_id: null, app_id: null, bot_app_id: null })
});
const PEOPLE = Object.freeze([{ user_id: "10", name: "Ada" }, { user_id: "11", name: "Ben" }]);
const BOTS = Object.freeze([{ bot_id: "7", chat_bot_id: "30", name: "Juno" }, { bot_id: "8", chat_bot_id: "31", name: "Max" }]);
const JUNO_LEADS = Object.freeze({ chatBotId: "30", botId: "7", botName: "Juno" });
const BEN_GMAIL = Object.freeze({ id: "50", pluginId: "gmail", status: "connected", userId: "11", label: "ben@example.com", name: "" });

/**
 * The turns over stand-ins, each answering as given: the home's bots in use (`homeBots`), who leads the chat (`leader`), the computer's `status`, the home's
 * `reachable` accounts, the chat's files (`list`, a function), the app the chat is for (`app`) and the home's apps by slug
 * (`drafted`), as findApps answers them.
 */
function turnsWith({ leader = JUNO_LEADS, status = { state: "awake", url: "https://example.com" }, reachable = [BEN_GMAIL], list = async () => ({}), app = null, drafted = [], existingFile, homeBots = [] } = {}) {
  const doubles = turnDoubles({});
  return createBotTurns({
    records: {
      ...doubles.records,
      directory: { ...doubles.records.directory, leaderOf: async () => leader, homeBotJobs: async () => homeBots, listHomeBots: async () => [{ id: "7", name: "Juno" }, { id: "8", name: "Max" }] },
      work: { ...doubles.records.work, routinesOf: async () => [] },
      chats: { ...doubles.records.chats, people: async () => PEOPLE, bots: async () => BOTS, names: async () => new Map([["10", "Ada"]]) },
      turns: { ...doubles.records.turns, planning: () => ({ currentTodos: async () => undefined, mergeTodos: async () => {}, jobNotes: async () => [], setJobNotes: async () => {} }) }
    },
    knowledge: { forTurn: async () => null, stateLines: async () => [], toolsFor: () => ({}) },
    roomsMemory: { limits: ROOMS_MEMORY_LIMITS, stateLines: async () => [], homeName: async () => "Rossi" },
    commonKnowledge: { stateLines: async () => [] },
    botNotes: { stateLines: async () => [] },
    profiles: { findById: async () => ({ email: "ada@example.com" }) },
    account: doubles.account,
    env: doubles.env,
    model: doubles.model,
    approvals: { decide: async () => "allow" },
    computer: { ...doubles.computer, status: async () => status },
    integrations: {
      ...doubles.integrations,
      appName: (id) => ({ gmail: "Gmail", "google-calendar": "Google Calendar" })[id] ?? id,
      skillNames: async () => [],
      reachableAccounts: async () => reachable,
      namesOf: async () => new Map([["11", "Ben"]])
    },
    files: { ...doubles.files, store: { ...doubles.files.store, list, ...(existingFile ? fileReads(existingFile) : {}) } },
    apps: { ...doubles.apps, apps: { ...doubles.apps.apps, builder: async () => null, findApp: async () => app,
      findApps: async (slugs) => drafted.filter((each) => slugs.includes(each.slug)) }, layers: { stateLine: async () => "" } },
    requests: { ask: async () => ({}) },
    cards: { settleDraft: async () => ({ messages: [] }) },
    tones: { homeTone: async () => "neutral" },
    countries: { countryOf: async () => null }
  });
}

/** The state note's lines for `seat`, after `history`, as a turn writes it, for whoever `call` acts for (nobody by default). */
async function stateLines(turns, { seat = SEAT, history = [], turnedOff = [], call = { context: {} } } = {}) {
  const note = await turns.currentState(seat, history, { timeZone: "UTC", turnedOff }, call);
  return note.split("\n");
}

/** The line that starts with `start`. */
const lineOf = (lines, start) => lines.find((line) => line.startsWith(start));

test("a chat's computer not started yet is said to start as soon as its leader uses it", async () => {
  const lines = await stateLines(turnsWith({ status: null }));
  assert.equal(lineOf(lines, "- This chat's computer"),
    "- This chat's computer: you lead this chat, so you alone use it. It's not started yet: it starts as soon as you use it. Everyone who can open this chat can use what it's signed in to.");
});

test("a chat's computer a person took over is said to be in their hands until they hand it back", async () => {
  const lines = await stateLines(turnsWith({ status: { state: "awake", url: "https://example.com", control: { name: "Ben" } } }));
  assert.equal(lineOf(lines, "- This chat's computer"),
    "- This chat's computer: you lead this chat, so you alone use it. It's in Ben's hands: wait until they hand it back. Everyone who can open this chat can use what it's signed in to.");
});

/** The state note's lines for Juno making apps in its own chat (buildsApps), in a home with `homeBots`. */
async function buildingLines(homeBots) {
  const note = await turnsWith({ homeBots }).currentState(SEAT, [], { timeZone: "UTC", builds: true }, { context: {} });
  return note.split("\n");
}

const BUILDING = "- What you do here: you make apps in this chat, so you have only the tools for that (apps, tables, data, views, " +
  "files, scripts, routines) and none for mail, calendars, contacts, Drive, GitHub, the Vault, connected accounts, web " +
  "pages, sign-ins, the chat's computer or coding, whatever else your instructions say of them. ";
const JUNO = { id: "7", name: "Juno", main: false };

test("the Builder making apps in its own chat passes mail and the like to the home's main bot, with no computer or hand-over line", async () => {
  const lines = await buildingLines([JUNO, { id: "8", name: "Max", main: true }]);
  assert.deepEqual([lineOf(lines, "- What you do here"), lineOf(lines, "- This chat's computer"), lineOf(lines, "- Hand-over")], [
    `${BUILDING}Pass a job with mail, calendars, contacts, Drive, GitHub or connected accounts to Max, the home's main bot, with ` +
      "message_bot, giving every detail it needs, and say so in one line: Max answers in this chat, and a mail it drafts or a " +
      "change it makes waits on a card for the person. Max can't open web pages, sign in, code or show a Vault item from " +
      "here, so for those tell the person to ask Max in their own chat with it or in a room with it.",
    undefined,
    undefined
  ]);
});

test("a Builder that isn't the home's main bot, leading a room, uses the chat's computer and passes mail and the like to the main bot", async () => {
  const note = await turnsWith({ homeBots: [JUNO, { id: "8", name: "Max", main: true }] })
    .currentState(SEAT, [], { timeZone: "UTC", buildersRole: true }, { context: {} });
  const lines = note.split("\n");
  assert.deepEqual([lineOf(lines, "- This chat's computer"), lineOf(lines, "- What you do")], [
    "- This chat's computer: you lead this chat, so you alone use it. It's awake, showing https://example.com. Everyone who can open this chat can use what it's signed in to.",
    "- What you do: you make the home's apps, so you have no tools for mail, calendars, contacts, Drive, GitHub, the Vault " +
      "or connected accounts, whatever else your instructions say of them. Pass a job with mail, calendars, contacts, Drive, " +
      "GitHub or connected accounts to Max, the home's main bot, with message_bot, giving every detail it needs, and say so in " +
      "one line: Max answers in this chat, and a mail it drafts or a change it makes waits on a card for the person. Max " +
      "can't show a Vault item from here, so for that tell the person to ask Max in their own chat with it or in a room with it."
  ]);
});

// A home whose Builder is its main bot (the owner, 19 Dec 2026): Juno is both. It acts as the main bot everywhere but in a
// person's Making apps chat with it and an app's chat, and says so first, so it answers for all it does, never only apps.
const JUNO_MAIN = [{ id: "7", name: "Juno", main: true }, { id: "8", name: "Max", main: false }];

/** The state note's lines for Juno, the home's main bot and its Builder, in a turn with `role` (run.role) in `seat`. */
async function mainBuilderLines(role = {}, seat = SEAT) {
  const note = await turnsWith({ homeBots: JUNO_MAIN }).currentState(seat, [], { timeZone: "UTC", builder: { id: "7", name: "Juno" }, ...role }, { context: {} });
  return note.split("\n");
}

test("a Builder that is the home's main bot, in its main bot's turns, is told it's the main bot first, and to hand an app to Making apps", async () => {
  const lines = await mainBuilderLines();
  assert.deepEqual([lineOf(lines, "- You are"), lineOf(lines, "- What you do")], [
    "- You are this home's main bot: you help the people here with everything they ask of you, and you're its Builder too. " +
      "You make apps only in each person's Making apps chat with you, never here: when someone asks for an app, a database, a " +
      "tracker or screens of their own, call make_app_in_making_apps with a brief written from this conversation (what it's " +
      "for, what to keep, who uses it), then say in one line that you've started it in Making apps, where they carry on " +
      "with you. Never start a room for it.",
    undefined
  ]);
});

test("a Builder that is the home's main bot, making apps in a Making apps chat, sends mail and the like back to its main chat, never to itself", async () => {
  const making = { ...SEAT, chat: { ...SEAT.chat, kind: "private", title: "Making apps", making_apps_bot_id: "7" } };
  const lines = await mainBuilderLines({ builds: true, buildersRole: true }, making);
  assert.deepEqual([lineOf(lines, "- You are"), lineOf(lines, "- What you do"), lineOf(lines, "- This chat's computer")], [
    "- You are this home's main bot, and its Builder too: here you make the home's apps.",
    `${BUILDING}For those, tell the person to ask you in your main chat with them or in a room with you, where you have ` +
      "them; never pass a job to yourself with message_bot.",
    undefined
  ]);
});

test("a Builder that is the home's main bot, in an app's chat, sends mail and the like back to its main chat, never to itself", async () => {
  const lines = await mainBuilderLines({ buildersRole: true }, { ...SEAT, chat: { ...SEAT.chat, app_id: "9" } });
  assert.deepEqual([lineOf(lines, "- You are"), lineOf(lines, "- What you do")], [
    "- You are this home's main bot, and its Builder too: here you make the home's apps.",
    "- What you do: you make the home's apps here, so you have no tools for mail, calendars, contacts, Drive, GitHub, the " +
      "Vault or connected accounts, whatever else your instructions say of them. For those, tell the person to ask you in your " +
      "main chat with them or in a room with you, where you have them; never pass a job to yourself with message_bot."
  ]);
});

test("a Builder of its own is told it's the home's Builder, and another bot whom the Builder is", async () => {
  const lines = async (builder) => (await turnsWith({ homeBots: [JUNO, { id: "8", name: "Max", main: true }] })
    .currentState(SEAT, [], { timeZone: "UTC", builder }, { context: {} })).split("\n");
  assert.deepEqual([
    (await lines({ id: "7", name: "Juno" })).find((line) => line.includes("Builder")),
    (await lines({ id: "8", name: "Max" })).find((line) => line.includes("Builder"))
  ], ["- You are this home's Builder.", "- This home's Builder: Max."]);
});

test("a hand-over waiting on the person says what for", async () => {
  const lines = await stateLines(turnsWith(), { seat: { ...SEAT, waiting_task: "Sign in to the bank" } });
  assert.equal(lineOf(lines, "- Hand-over"), "- Hand-over: waiting for the person to: Sign in to the bank.");
});

test("a chat with no leader says no bot there can use its computer", async () => {
  const lines = await stateLines(turnsWith({ leader: null }));
  assert.equal(lineOf(lines, "- This chat's computer"), "- This chat's computer: no bot here can use it right now.");
});

test("a secure form the bot sent and the person hasn't filled says it's waiting for them", async () => {
  const history = [{ kind: "secure_form", role: "bot", authorBotId: "7", body: { status: "pending" } }];
  const lines = await stateLines(turnsWith(), { history });
  assert.equal(lineOf(lines, "- Secure form"), "- Secure form: waiting for the person to fill it in.");
});

test("the home's everyone chat says it's the chat with everyone in it", async () => {
  const lines = await stateLines(turnsWith(), { seat: { ...SEAT, chat: { ...SEAT.chat, everyone: true } } });
  assert.equal(lineOf(lines, "- This chat:"), '- This chat: "Trip", public: everyone in this home can open it. It\'s the home\'s chat with everyone in it.');
});

test("a bot alone in its chat is told it's the only bot in it", async () => {
  const turns = turnsWith();
  const note = await turns.currentState(SEAT, [], { timeZone: "UTC", present: { people: PEOPLE, bots: [BOTS[0]] } }, { context: {} });
  assert.equal(lineOf(note.split("\n"), "- People in it"), "- People in it: Ada, Ben. You're the only bot in it.");
});

test("what the home switched off in Connect accounts is said, never to be done another way", async () => {
  const lines = await stateLines(turnsWith(), { turnedOff: ["Gmail: send email", "Google Calendar: remove events"] });
  assert.equal(lineOf(lines, "- Switched off"),
    "- Switched off in Connect accounts, so never do these, not with the app's tools and not on its website in your browser either: " +
    "Gmail: send email; Google Calendar: remove events. If asked, say in a line that they're switched off in Connect accounts and can be " +
    "turned back on there; don't try another way.");
});

test("a private chat's folders say the bot's and the home's are only read there", async () => {
  const lines = await stateLines(turnsWith(), { seat: { ...SEAT, chat: { ...SEAT.chat, kind: "private" } } });
  assert.equal(lineOf(lines, "- Your folders"),
    "- Your folders here: /files/chat (this chat's), and /files/bot and /files/shared to read (putting something there needs transfer_file and a person's OK, as this chat is private).");
});

test("accounts added but not signed in yet are named as waiting for sign-in", async () => {
  const waiting = [
    { id: "51", pluginId: "gmail", status: "needs-auth", userId: "10", label: "kim@example.com", name: "" },
    { id: "52", pluginId: "google-calendar", status: "needs-auth", userId: "10", label: "", name: "" }
  ];
  const lines = await stateLines(turnsWith({ reachable: [BEN_GMAIL, ...waiting] }));
  assert.equal(lineOf(lines, "- The home's connected accounts"),
    "- The home's connected accounts, which you use for the person you're working for: Gmail: ben@example.com (the home's, connected by Ben). " +
    "Added but waiting for sign-in in Connect accounts: Gmail (kim@example.com); Google Calendar.");
});

// The person, 18 Dec: a bot called a mailbox someone else connected "your mailbox" and asked them to check its sign-in
// alerts. Only an account the asker connected is theirs; one someone else connected is the home's, connected by them.
test("an account the asker connected reads as connected by them, their own address as theirs, and one someone else connected as the home's", async () => {
  const adas = [
    { id: "53", pluginId: "gmail", status: "connected", userId: "10", label: "ada@example.com", name: "" },
    { id: "54", pluginId: "google-calendar", status: "connected", userId: "10", label: "team@example.com", name: "" }
  ];
  const lines = await stateLines(turnsWith({ reachable: [BEN_GMAIL, ...adas] }), { call: { context: { actor: { id: "10" } } } });
  assert.equal(lineOf(lines, "- The home's connected accounts"),
    "- The home's connected accounts, which you use for the person you're working for: Gmail: 2 accounts, " +
    "ben@example.com (the home's, connected by Ben); ada@example.com (the person's own, shared with the home, connected by them). " +
    "Google Calendar: team@example.com (connected by them).");
});

test("an account at the asker's own address that someone else connected is the home's, never the asker's own", async () => {
  const bens = [{ id: "55", pluginId: "gmail", status: "connected", userId: "11", label: "ada@example.com", name: "" }];
  const lines = await stateLines(turnsWith({ reachable: bens }), { call: { context: { actor: { id: "10" } } } });
  assert.equal(lineOf(lines, "- The home's connected accounts"),
    "- The home's connected accounts, which you use for the person you're working for: Gmail: ada@example.com (the home's, connected by Ben).");
});

test("recent files that can't be listed are said to be unavailable right now", async () => {
  const lines = await stateLines(turnsWith({ list: async () => { throw new Error("The disk didn't answer."); } }));
  assert.equal(lineOf(lines, "- Recent files"),
    "- Recent files you can open, kept by Mercbot (not a Google Drive or OneDrive; use list_drive_files for those): unavailable right now.");
});

test("recent files on a Google Drive to sign in again say so, in the Drive's words, ending the line once", async () => {
  // As driveStorage.js refuses: a sentence of its own, with its full stop.
  const signIn = Object.assign(new Error("This home's files are in Google Drive, which needs signing in again."), { code: "files_storage_sign_in_again" });
  const lines = await stateLines(turnsWith({ list: async () => { throw signIn; } }));
  assert.equal(lineOf(lines, "- Recent files"),
    "- Recent files you can open, kept by Mercbot (not a Google Drive or OneDrive; use list_drive_files for those): " +
    "unavailable: This home's files are in Google Drive, which needs signing in again.");
});

test("an app's chat says which app it's for, by name and slug, and which version is live with no draft waiting", async () => {
  const app = { name: "Recipes", slug: "recipes", liveVersionId: "40", liveVersion: 2, draftVersionId: null };
  const lines = await stateLines(turnsWith({ app }), { seat: { ...SEAT, chat: { ...SEAT.chat, app_id: "4" } } });
  assert.equal(lineOf(lines, "- This chat is for"),
    '- This chat is for the app "Recipes" (slug recipes); work on that app here. Live version 2, no draft waiting.');
});

test("an app's chat with a draft waiting says it has a draft not yet published", async () => {
  const app = { name: "Recipes", slug: "recipes", liveVersionId: "40", liveVersion: 2, draftVersionId: "41" };
  const lines = await stateLines(turnsWith({ app }), { seat: { ...SEAT, chat: { ...SEAT.chat, app_id: "4" } } });
  assert.equal(lineOf(lines, "- This chat is for"),
    '- This chat is for the app "Recipes" (slug recipes); work on that app here. Live version 2; it has a draft not yet published.');
});

test("an app's chat for an app never published says so", async () => {
  const app = { name: "Recipes", slug: "recipes", liveVersionId: null, liveVersion: null, draftVersionId: "41" };
  const lines = await stateLines(turnsWith({ app }), { seat: { ...SEAT, chat: { ...SEAT.chat, app_id: "4" } } });
  assert.equal(lineOf(lines, "- This chat is for"),
    '- This chat is for the app "Recipes" (slug recipes); work on that app here. Not published yet; it has a draft not yet published.');
});

test("apps whose drafts were saved in a chat say, as they are now, which version is live and whether a draft still waits", async () => {
  const drafted = [
    { name: "Lessons", slug: "lessons", liveVersionId: "60", liveVersion: 2, draftVersionId: null },
    { name: "Pantry", slug: "pantry", liveVersionId: null, liveVersion: null, draftVersionId: "70" }
  ];
  const card = (slug, name) => ({ kind: "app_draft", role: "bot", body: { slug, name, summary: "A change", versionId: "1" } });
  const history = [card("lessons", "Lessons"), card("pantry", "Pantry"), card("lessons", "Lessons"), card("gone", "Gone")];
  const lines = await stateLines(turnsWith({ drafted }), { history });
  assert.equal(lineOf(lines, "- Apps whose drafts were saved in this chat"),
    '- Apps whose drafts were saved in this chat, as they are now (a draft published since is live, not waiting): ' +
    '"Lessons" (slug lessons): Live version 2, no draft waiting; "Pantry" (slug pantry): Not published yet; it has a draft not yet published.');
});

test("a chat with no app draft saved in it says nothing of drafts, and an app's chat leaves its own app to its line", async () => {
  const app = { name: "Recipes", slug: "recipes", liveVersionId: "40", liveVersion: 3, draftVersionId: null };
  const history = [{ kind: "app_draft", role: "bot", body: { slug: "recipes", name: "Recipes", summary: "A change", versionId: "1" } }];
  const plain = await stateLines(turnsWith({ drafted: [app] }));
  const own = await stateLines(turnsWith({ app, drafted: [app] }), { seat: { ...SEAT, chat: { ...SEAT.chat, app_id: "4" } }, history });
  assert.deepEqual([lineOf(plain, "- Apps whose drafts"), lineOf(own, "- Apps whose drafts")], [undefined, undefined]);
});

test("a picture over the size the model takes stays a note, and one at that size is loaded", async (context) => {
  const folder = await tempFolder(context, "mb-pictures-");
  await writeFile(path.join(folder, "big.png"), Buffer.alloc(PICTURE_LIMIT + 1));
  await writeFile(path.join(folder, "fits.png"), Buffer.alloc(PICTURE_LIMIT));
  const turns = turnsWith({ existingFile: async (_place, wanted) => ({ real: path.join(folder, path.basename(wanted)) }) });
  const big = { path: "/files/chat/big.png", name: "big.png" };
  const fits = { path: "/files/chat/fits.png", name: "fits.png" };
  const history = [{ kind: "text", role: "user", body: { text: "What are these?", attachments: [big, fits] } }];
  const [latest] = await turns.withPictures(SEAT, history);
  const [first, second] = latest.body.attachments;
  // Its keys, not the attachment itself: a picture loaded by mistake would put 10 MB into the failure's diff.
  assert.deepEqual(Object.entries(first).map(([key, value]) => [key, typeof value === "string" ? value : typeof value]), [["path", "/files/chat/big.png"], ["name", "big.png"]]);
  assert.deepEqual([second.path, second.picture.mediaType, second.picture.data.length], ["/files/chat/fits.png", "image/png", PICTURE_LIMIT]);
});
