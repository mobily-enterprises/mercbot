import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// The mail interface for apps' scripts (D-256) on the test database: `mail.mailboxes()` lists the Gmail and Sedna
// mailboxes of the connected apps the app may use (Outlook and Email, not allowed, are problems saying so), `mail.arrived` and
// `mail.read` answer one shape whatever the provider, `mail.draft` saves a draft through the person's approval rules,
// and a run's mail calls have their own allowance. Nothing of the mail is kept. A stand-in answers as appConnected.js's
// `run` does, each request kept.

function mailApps() {
  const asked = [];
  const answers = {
    "gmail mail_account.labels": { mailboxes: [{ account: "pat@example.com", labels: [{ id: "INBOX", name: "INBOX", system: true }, { id: "SPAM", name: "SPAM", system: true }, { id: "Label_1", name: "Quotes" }] }] },
    "sedna sedna_lists.teams": { result: [{ id: "11", name: "Chartering" }] },
    "gmail mail_account.arrived": { account: "pat@example.com", messages: [{ id: "m1", threadId: "t1", from: "Kim <kim@example.com>", to: "", subject: "Quote", received: "2026-12-04T10:00:00.000Z", snippet: "Quote…", unread: true }], position: "510", more: false },
    "sedna sedna_messages.since": { result: { messages: [{ id: "1001", from: "Kim Broker <kim@brokers.example>", subject: "Fixture recap", received: "2026-11-19T08:00:00Z", snippet: "Fixture…", teams: ["Chartering"] }], position: "{\"cursor\":\"c2\",\"seen\":[]}", more: true } },
    "gmail read_email": { id: "m1", from: "Kim <kim@example.com>", to: "pat@example.com", subject: "Quote", date: "Thu, 4 Dec 2026 10:00:00 +0000", text: "Twelve boxes at 40 each." },
    "gmail mail_drafts.create": { status: "done", result: { id: "d1" } }
  };
  return {
    asked,
    usable: () => true,
    choices: async () => [],
    actions: async () => [],
    async run(_call, request, mode) {
      asked.push({ ...request, mode });
      return answers[`${request.app} ${request.action}`] ?? { error: `no answer for ${request.app} ${request.action}` };
    }
  };
}

const ANSWERS = { mailboxes: { mailboxes: [], problems: [] }, arrived: { messages: [], position: "", more: false }, read: { text: "" }, draft: { status: "done" } };
const SCRIPTS = [
  {
    key: "check_mail",
    kind: "action",
    summary: "Reads what arrived in the inbox and Sedna.",
    code: [
      "async function main() {",
      "  const { mailboxes, problems } = await mail.mailboxes();",
      "  const inbox = mailboxes.find((box) => box.id === \"INBOX\");",
      "  const team = mailboxes.find((box) => box.provider === \"Sedna\");",
      "  const gmail = await mail.arrived(inbox, \"500\");",
      "  const sedna = await mail.arrived(team, \"\");",
      "  const opened = await mail.read(inbox, gmail.messages[0].id);",
      "  return { mailboxes, problems: problems.map((p) => [p.provider, p.notAllowed]), gmail, sedna, opened };",
      "}"
    ].join("\n"),
    tests: [{ name: "reads", input: {}, mail: { ...ANSWERS, mailboxes: { mailboxes: [{ provider: "Gmail", id: "INBOX" }, { provider: "Sedna", id: "11" }], problems: [] }, arrived: { messages: [{ id: "m1" }], position: "1", more: false } }, expect: { mailboxes: [{ provider: "Gmail", id: "INBOX" }, { provider: "Sedna", id: "11" }], problems: [], gmail: { messages: [{ id: "m1" }], position: "1", more: false }, sedna: { messages: [{ id: "m1" }], position: "1", more: false }, opened: { text: "" } } }]
  },
  {
    key: "reply",
    kind: "action",
    summary: "Saves a reply as a draft.",
    code: "async function main() { return mail.draft({ provider: \"Gmail\", account: \"pat@example.com\", id: \"INBOX\" }, { to: [\"kim@example.com\"], subject: \"Re: Quote\", text: \"Thanks\" }); }",
    tests: [{ name: "drafts", input: {}, mail: ANSWERS, expect: { status: "done" } }]
  },
  {
    key: "too_many",
    kind: "action",
    summary: "Asks for new mail more often than a run may.",
    code: "async function main() { for (let n = 0; n < 11; n += 1) await mail.arrived({ provider: \"Gmail\", account: \"pat@example.com\", id: \"INBOX\" }, \"500\"); return { done: true }; }",
    tests: [{ name: "loops", input: {}, mail: ANSWERS, expect: { done: true } }]
  }
];

test("an app's scripts read the home's Gmail and Sedna in one shape, draft through approvals, and keep nothing", async (context) => {
  const cleanup = cleanupStack(context);
  const provider = mailApps();
  const home = await appsHome(cleanup, { slug: "apps-script-mail", extras: { inputs: { "mercbot.app-connected": provider } } });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { trustMs: Infinity, beforeSave: (...args) => scripts.beforeSave(...args) });
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "script mail test secret" });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env });
  const layerSchedule = createLayerSchedule({ resources, gate, registry, connected: () => provider, systemContext, webhooks });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env, homeBots: async () => [], connected: () => provider, webhooks, layerSchedule });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await apps.createApp(owner, { name: "Quotes" }, options);
  for (const entry of SCRIPTS) assert.deepEqual((await scripts.save(owner, "quotes", entry, options)).errors, [], entry.key);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "quotes", {}, options);
  const app = await apps.find("quotes", options);
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["gmail", "sedna"]) });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const press = (key) => scripts.runNamed("action", app.id, key, {}, { kind: "button" }, null, options, { confirms: [] });
  const tablesBefore = await knex("app_tables").count({ n: "*" }).first();

  const read = await press("check_mail");
  assert.deepEqual(read.mailboxes, [
    { provider: "Gmail", account: "pat@example.com", id: "INBOX", name: "INBOX" },
    { provider: "Gmail", account: "pat@example.com", id: "Label_1", name: "Quotes" },
    { provider: "Sedna", account: "", id: "11", name: "Chartering" }
  ]);
  assert.deepEqual(read.problems, [["Outlook", true], ["Email", true]]);
  assert.deepEqual(read.gmail, {
    messages: [{ id: "m1", threadId: "t1", from: "Kim <kim@example.com>", to: "", subject: "Quote", received: "2026-12-04T10:00:00.000Z", snippet: "Quote…", unread: true }],
    position: "510",
    more: false
  });
  assert.deepEqual(read.sedna, {
    messages: [{ id: "1001", threadId: "", from: "Kim Broker <kim@brokers.example>", to: "", subject: "Fixture recap", received: "2026-11-19T08:00:00Z", snippet: "Fixture…", unread: null }],
    position: "{\"cursor\":\"c2\",\"seen\":[]}",
    more: true
  });
  assert.deepEqual(read.opened, { id: "m1", from: "Kim <kim@example.com>", to: "pat@example.com", cc: "", subject: "Quote", date: "Thu, 4 Dec 2026 10:00:00 +0000", text: "Twelve boxes at 40 each." });
  assert.deepEqual(provider.asked.map(({ app: id, action, input, account, mode }) => [id, action, input, account, mode]), [
    ["gmail", "mail_account.labels", {}, "", "button"],
    ["sedna", "sedna_lists.teams", {}, "", "button"],
    ["gmail", "mail_account.arrived", { mailbox: "INBOX", position: "500" }, "pat@example.com", "button"],
    ["sedna", "sedna_messages.since", { position: "", team: "11" }, "", "button"],
    ["gmail", "read_email", { id: "m1" }, "pat@example.com", "button"]
  ]);

  // A draft goes through the person's approval rules (the stand-in made it), and is never sent.
  provider.asked.length = 0;
  assert.deepEqual(await press("reply"), { status: "done", result: { id: "d1" } });
  assert.deepEqual(provider.asked.map(({ action, input }) => [action, input]), [["mail_drafts.create", { to: ["kim@example.com"], cc: [], subject: "Re: Quote", text: "Thanks" }]]);

  // A run's mail has its own allowance of connected calls.
  await assert.rejects(press("too_many"), /at most 10 connected-app calls per run/u);
  // Nothing of the mail became the home's: no table was made.
  assert.deepEqual(await knex("app_tables").count({ n: "*" }).first(), tablesBefore);
});
