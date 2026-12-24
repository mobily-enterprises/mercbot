import assert from "node:assert/strict";
import test from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createCalendarSync } from "../../packages/apps/src/server/calendarSync.js";
import { layerAsk } from "../../packages/apps/src/server/layerAccess.js";
import { createAppConnected } from "../../packages/bots/src/server/appConnected.js";
import { createAppMessages } from "../../packages/bots/src/server/appMessages.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { GITHUB_ACTIONS } from "../../packages/bots/src/server/githubTools.js";
import { buildLayerTools } from "../../packages/bots/src/server/layerTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import gmail from "../../plugins/gmail/plugin.json" with { type: "json" };
import googleCalendar from "../../plugins/google-calendar/plugin.json" with { type: "json" };

// "Only the connector sends or changes" (the owner, 21 Dec 2026): a connected account whose connector switched it on
// (`onlyConnectorWrites`) takes a send or a change only for them. Anyone else's (their bots, an app's button they press, a
// linked calendar's write-through, an app's job or public form that doesn't run as the connector) is refused, asked on no
// card, in one sentence naming the connector; reading it stays everyone's. Sam (person 8) connected the account and keeps
// it; Pat (person 7) is the other member. Google's APIs are stand-ins, and a test copy only logs a send (D-69).

const KEPT_MAIL = "Sam keeps Gmail sam@example.com for themselves: only they can send or change things with it. Reading it is fine.";
const KEPT_CALENDAR = "Sam keeps Google Calendar sam@example.com for themselves: only they can send or change things with it. Reading it is fine.";

const samsGmail = { id: "2", pluginId: "gmail", name: "", label: "sam@example.com", status: "connected", userId: "8", onlyConnectorWrites: true };
const samsCalendar = { id: "1", pluginId: "google-calendar", name: "", label: "sam@example.com", status: "connected", userId: "8", onlyConnectorWrites: true };

/** Google's APIs: Sam's calendar, a draft "Rota" to Ana, an email "Rota notes" a search finds; each request kept as "METHOD url". */
function googleApis(context) {
  return routeFetch(context, {
    "/calendarList": [200, { items: [{ id: "primary", summary: "Sam", primary: true, timeZone: "Australia/Perth", accessRole: "owner" }] }],
    "/events/e1": [200, { id: "e1", summary: "Dentist", start: { dateTime: "2026-11-04T09:00:00+08:00" }, end: { dateTime: "2026-11-04T10:00:00+08:00" } }],
    "POST /calendars/primary/events": [200, { id: "e2", summary: "Lunch", start: { dateTime: "2026-11-04T13:00:00+08:00" }, end: { dateTime: "2026-11-04T14:00:00+08:00" } }],
    "/drafts/d1": [200, { id: "d1", message: { id: "m1", payload: { headers: [{ name: "Subject", value: "Rota" }, { name: "To", value: "ana@example.com" }] } } }],
    "/messages?q=": [200, { messages: [{ id: "m2" }] }],
    "/messages/m2": [200, { id: "m2", threadId: "t2", payload: { mimeType: "text/plain", headers: [{ name: "Subject", value: "Rota notes" }], body: { data: "" } } }]
  }, { batches: true, record: ({ method, url }) => `${method} ${url}` });
}

const integrationsWith = (account) => ({
  app: (id) => ({ gmail, "google-calendar": googleCalendar })[id] || null,
  appName: (id) => ({ gmail: "Gmail", "google-calendar": "Google Calendar" })[id] || id,
  toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: [account.pluginId] }),
  reachableAccounts: async () => [account],
  reachableAccount: async (id) => {
    if (String(id) !== String(account.id)) throw Object.assign(new Error("That account isn't connected any more."), { statusCode: 404 });
    return account;
  },
  namesOf: async () => new Map([["8", "Sam"]]),
  connections: { accessToken: async () => accessOf("sam") },
  connectors: { apps: () => [] }
});

/** Approvals with Auto-review off: anything goes ahead; each change they are asked about kept in `decided`. */
function allowing(decided) {
  return { decide: async (action) => (decided.push(action), "allow") };
}

/** A bot's turn for `person` (7 is Pat, 8 is Sam) in their private chat, with `account` the home's one connected account. */
function turnFor(person, account) {
  const decided = [];
  const seat = { id: "3", workspace_id: "1", user_id: person, chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } };
  const doubles = turnDoubles({ approvals: allowing(decided), computer: null, integrations: integrationsWith(account), seat, call: { context: { actor: { id: person } } } });
  const latestMessage = async (_chat, wanted) => (wanted.role === "user" ? { id: "40", body: { text: "Send the rota draft" } } : null);
  doubles.records = { ...doubles.records, turns: { ...doubles.records.turns, latestMessage } };
  return { ...buildTools(doubles), decided };
}

const appConnectedFor = (account, decided = []) => createAppConnected({
  integrations: integrationsWith(account), profiles: { findById: async () => null }, env: { APP_ENV: "test" },
  records: { work: null, bots: null, turns: null }, apps: null, approvals: allowing(decided), meter: createMeter({ recorder: FREE_RECORDER })
});

test("another member's bot sending from a mailbox its connector keeps is refused in words naming them: nothing sent, no card", async (context) => {
  const calls = googleApis(context);
  const info = context.mock.method(console, "info", () => {});
  const turn = turnFor("7", samsGmail);
  assert.deepEqual(await turn.tools.mailDrafts.execute({ action: "send", acknowledgement: "", id: "d1", personAsked: true }), { error: KEPT_MAIL });
  assert.deepEqual([turn.after, turn.decided, info.mock.callCount(), calls], [[], [], 0, []], "no card, no rules asked, nothing sent or read");
});

test("another member's bot can't put a mailbox its connector keeps on a draft card to send from", async (context) => {
  googleApis(context);
  const turn = turnFor("7", samsGmail);
  assert.deepEqual(await turn.tools.showDraft.execute({ from: "sam@example.com", to: "ana@example.com", text: "Hi Ana, the rota's attached." }), { error: KEPT_MAIL });
  assert.deepEqual(turn.after, [], "no draft card");
});

test("the connector's own bot sends from the mailbox they keep, as usual", async (context) => {
  googleApis(context);
  const info = context.mock.method(console, "info", () => {});
  const turn = turnFor("8", samsGmail);
  assert.equal((await turn.tools.mailDrafts.execute({ action: "send", acknowledgement: "", id: "d1", personAsked: true })).status, "done");
  assert.deepEqual(turn.before.map((line) => line.body.text), ["Sent the draft: Rota"]);
  assert.equal(info.mock.callCount(), 1, "the test copy logs the send (D-69)");
});

test("another member's bot still searches and reads a mailbox its connector keeps", async (context) => {
  googleApis(context);
  const turn = turnFor("7", samsGmail);
  const found = await turn.tools.searchEmail.execute({ query: "rota" });
  assert.deepEqual(found.mailboxes.map(({ address, emails }) => [address, emails.map((email) => email.id)]), [["sam@example.com", ["m2"]]]);
});

test("another member's bot adding an event to a calendar its connector keeps is refused: nothing added, no card", async (context) => {
  const calls = googleApis(context);
  const turn = turnFor("7", samsCalendar);
  const lunch = { acknowledgement: "", title: "Lunch", start: "2026-11-04T13:00", end: "2026-11-04T14:00", timezone: "Australia/Perth", personAsked: true };
  assert.deepEqual(await turn.tools.addCalendarEvent.execute(lunch), { error: KEPT_CALENDAR });
  assert.deepEqual([turn.after, turn.decided], [[], []]);
  assert.deepEqual(calls.filter((line) => !line.startsWith("GET")), [], "the calendar is unchanged");
});

test("an app's button another member presses to send from a mailbox its connector keeps is refused in the same words", async (context) => {
  const calls = googleApis(context);
  const info = context.mock.method(console, "info", () => {});
  const decided = [];
  const pressed = appConnectedFor(samsGmail, decided).run({ context: { actor: { id: "7" } } }, { app: "gmail", action: "mail_drafts.send", input: { id: "d1" } }, "button");
  await assert.rejects(pressed, { code: "apps_connected_refused", message: KEPT_MAIL });
  assert.deepEqual([decided, info.mock.callCount(), calls], [[], 0, []], "no question for anyone, nothing sent");
});

test("a change an app's button left waiting, confirmed after its connector kept the mailbox, is refused at the yes: nothing sent", async (context) => {
  const calls = googleApis(context);
  const info = context.mock.method(console, "info", () => {});
  const confirmed = appConnectedFor(samsGmail).runConfirmed({ context: { actor: { id: "7" } } }, "gmail", {
    actionId: "mail_drafts.send", args: { id: "d1", account: "sam@example.com", personAsked: true }
  });
  await assert.rejects(confirmed, { code: "apps_connected_refused", message: KEPT_MAIL });
  assert.deepEqual([info.mock.callCount(), calls.filter((line) => !line.startsWith("GET"))], [0, []], "nothing sent");
});

test("a linked calendar's write-through of another member's change is refused, though the connector linked it", async (context) => {
  const calls = googleApis(context);
  const systemContext = () => ({ forWorkspace: (workspaceId, { actorId }) => ({ actor: { id: actorId }, workspace: { id: workspaceId } }) });
  const ask = layerAsk({ connected: () => appConnectedFor(samsCalendar), systemContext }, {
    workspaceId: "1", actorOf: (owner) => owner.linked_by, providers: { Google: "google-calendar" }, personAsked: true, missing: "no one", writer: "7"
  });
  const answer = await ask({ provider: "Google", account: "sam@example.com", linked_by: "8" }, "change_calendar_event", { eventId: "e1", calendarId: "primary", start: "2026-11-04T10:00", timezone: "Australia/Perth" });
  assert.deepEqual(answer, { error: KEPT_CALENDAR, code: "apps_connected_refused" });
  assert.deepEqual(calls.filter((line) => !line.startsWith("GET")), [], "the calendar is unchanged");
});

test("another member's bot can't link a calendar its connector keeps to the home: refused before any card", async (context) => {
  googleApis(context);
  const pat = { context: { actor: { id: "7" } } };
  const connected = appConnectedFor(samsCalendar);
  // The calendar layer's picker, its provider asked through the connected apps as Pat, as the home's layers ask it.
  const ask = (calendar, action, input) => connected.run(pat, { app: { Google: "google-calendar" }[calendar.provider], action, input, account: calendar.account }, "read")
    .catch((error) => ({ error: error.message, code: error.code }));
  const layer = createCalendarSync({ schedule: {}, rec: async () => [], ask, notices: null, zone: async () => "UTC" });
  const asked = [];
  const tools = buildLayerTools({
    apps: { layers: { calendarChoices: () => layer.available() } }, call: pat, userId: "7", actor: async () => ({ type: "bot", id: "3", name: "Helper" }),
    failed: (error) => ({ error: error.message }), attempt: async (actionId) => (asked.push(actionId), { status: "waiting_for_approval" })
  });
  // The account as the picker lists it, by its app among the calendar apps.
  const linking = await tools.calendarsLink.execute({ action: "link", provider: "Google", account: "Google Calendar: sam@example.com", id: "primary" }, {});
  assert.deepEqual([linking, asked], [{ error: KEPT_CALENDAR }, []]);
});

test("linking a calendar its connector keeps to an app's layer is refused for another member, and theirs alone to make", async () => {
  const connected = appConnectedFor(samsCalendar);
  const calendar = { app: "google-calendar", account: "sam@example.com" };
  await assert.rejects(connected.mayChange({ context: { actor: { id: "7" } } }, calendar), { code: "apps_connected_refused", message: KEPT_CALENDAR });
  assert.equal(await connected.mayChange({ context: { actor: { id: "8" } } }, calendar), undefined);
});

/** The app's sends (D-137) with Sam's Gmail chosen as the app's mailbox. */
const appMessages = () => createAppMessages({ records: null, integrations: integrationsWith(samsGmail), env: { APP_ENV: "test" }, systemContext: null, notices: null });
const EMAIL = { account: "2", to: ["ana@example.com"], subject: "Your booking", text: "See you on Tuesday." };

test("an app's job that runs as the connector emails from the mailbox they keep", async (context) => {
  const info = context.mock.method(console, "info", () => {});
  await appMessages().sendEmail({ context: {} }, { ...EMAIL, writer: "8" });
  assert.equal(info.mock.callCount(), 1, "the test copy logs the send (D-69)");
});

test("an app's job that runs as another member is refused the mailbox its connector keeps, nothing sent", async (context) => {
  const info = context.mock.method(console, "info", () => {});
  await assert.rejects(appMessages().sendEmail({ context: {} }, { ...EMAIL, writer: "7" }), { code: "apps_email_mailbox_kept", message: KEPT_MAIL });
  assert.equal(info.mock.callCount(), 0);
});

test("a public form, which acts for no one, is refused the mailbox its connector keeps, nothing sent", async (context) => {
  const info = context.mock.method(console, "info", () => {});
  await assert.rejects(appMessages().sendEmail({ context: {} }, { ...EMAIL, writer: "" }), { code: "apps_email_mailbox_kept", message: KEPT_MAIL });
  assert.equal(info.mock.callCount(), 0);
});

test("a GitHub change's yes, after its connector kept the account, is refused at the yes: nothing changed on GitHub", async (context) => {
  const calls = routeFetch(context, {}, { record: ({ method, url }) => `${method} ${url}` });
  const samsGithub = { id: "4", pluginId: "github", name: "", label: "sam-codes", status: "connected", userId: "8", onlyConnectorWrites: true };
  const integrations = { ...integrationsWith(samsGithub), appName: () => "GitHub" };
  // As a card's yes runs it (botCards.js answerChoice): Pat's call, a change.
  const ran = GITHUB_ACTIONS["github_change.label_delete"].run(
    { integrations, call: { context: { actor: { id: "7" } } }, skip: [], changes: true, env: { APP_ENV: "production" } },
    { repo: "sam/site", name: "old" }
  );
  await assert.rejects(ran, { message: "Sam keeps GitHub sam-codes for themselves: only they can send or change things with it. Reading it is fine." });
  assert.deepEqual(calls, [], "nothing asked of GitHub");
});
