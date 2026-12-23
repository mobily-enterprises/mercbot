import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";

// The mail interface for apps' scripts (D-256) on the test database: `mail.mailboxes()` lists the Gmail and Sedna
// mailboxes of the connected apps the app may use (Outlook and Email, not allowed, are problems saying so), `mail.arrived` and
// `mail.read` answer one shape whatever the provider, `mail.draft` saves a draft through the person's approval rules
// from a button and never from a job, which only reads, and a run's mail calls have their own allowance; a mailbox of
// no provider is refused in words. Listing the mailboxes asks each provider once, however many it has. Nothing of the
// mail is kept. A stand-in answers as appConnected.js's `run` does, each request kept.

/** The stand-in, with `more` answers in place of its own (by "app action"). */
function mailApps(more = {}) {
  const asked = [];
  const answers = {
    "gmail mail_account.labels": { mailboxes: [{ account: "pat@example.com", labels: [{ id: "INBOX", name: "INBOX", system: true }, { id: "SPAM", name: "SPAM", system: true }, { id: "Label_1", name: "Quotes" }] }] },
    "sedna sedna_lists.teams": { result: [{ id: "11", name: "Chartering" }] },
    "gmail mail_account.arrived": { account: "pat@example.com", messages: [{ id: "m1", threadId: "t1", from: "Kim <kim@example.com>", to: "", subject: "Quote", received: "2026-12-04T10:00:00.000Z", snippet: "Quote…", unread: true }], position: "510", more: false },
    "sedna sedna_messages.since": { result: { messages: [{ id: "1001", from: "Kim Broker <kim@brokers.example>", subject: "Fixture recap", received: "2026-11-19T08:00:00Z", snippet: "Fixture…", teams: ["Chartering"] }], position: "{\"cursor\":\"c2\",\"seen\":[]}", more: true } },
    "gmail read_email": { id: "m1", from: "Kim <kim@example.com>", to: "pat@example.com", subject: "Quote", date: "Thu, 4 Dec 2026 10:00:00 +0000", text: "Twelve boxes at 40 each." },
    "gmail mail_drafts.create": { status: "done", result: { id: "d1" } },
    ...more
  };
  return {
    asked,
    usable: () => true,
    choices: async () => [],
    actions: async () => [],
    async run(_call, request, mode) {
      asked.push({ ...request, mode });
      // As appConnected.js refuses it: a change asked for by anything but a button press.
      if (request.action === "mail_drafts.create" && mode !== "button") {
        throw Object.assign(new Error("Only a button someone presses can change anything in a connected account; a job or a screen only reads."), { code: "apps_connected_write_refused" });
      }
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
    key: "nightly",
    kind: "job",
    summary: "Looks at the inbox each night and saves a note to Kim.",
    settings: { every: "day" },
    code: "async function main() { const inbox = { provider: \"Gmail\", account: \"pat@example.com\", id: \"INBOX\" }; await mail.arrived(inbox, \"500\"); return mail.draft(inbox, { to: [\"kim@example.com\"], subject: \"Hi\", text: \"Hi\" }); }",
    tests: [{ name: "looks", input: {}, mail: ANSWERS, expect: { status: "done" } }]
  },
  {
    key: "odd_box",
    kind: "action",
    summary: "Asks for the mail of a mailbox no provider has.",
    code: "async function main() { return mail.arrived({ provider: \"toString\", account: \"\", id: \"INBOX\" }, \"\"); }",
    tests: [{ name: "asks", input: {}, mail: ANSWERS, expect: ANSWERS.arrived }]
  },
  {
    key: "count_boxes",
    kind: "action",
    summary: "Counts the mailboxes.",
    code: "async function main() { const { mailboxes, problems } = await mail.mailboxes(); return { boxes: mailboxes.length, problems: problems.length }; }",
    tests: [{ name: "counts", input: {}, mail: ANSWERS, expect: { boxes: 0, problems: 0 } }]
  },
  {
    key: "too_many",
    kind: "action",
    summary: "Asks for new mail more often than a run may.",
    code: "async function main() { for (let n = 0; n < 11; n += 1) await mail.arrived({ provider: \"Gmail\", account: \"pat@example.com\", id: \"INBOX\" }, \"500\"); return { done: true }; }",
    tests: [{ name: "loops", input: {}, mail: ANSWERS, expect: { done: true } }]
  }
];

/** A home with the Quotes app and its scripts, published, Gmail and Sedna allowed, on `provider`. */
async function mailHome(context, provider, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug, extras: { inputs: { "mercbot.app-connected": provider } } });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "script mail test secret" });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env });
  const layerSchedule = createLayerSchedule({ resources, gate, registry, connected: () => provider, systemContext, homeZone: createHomeZone({ resources }), webhooks });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env, connected: () => provider, webhooks, layerSchedule });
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
  return { knex, app, scripts, press };
}

// One home made once, each behaviour a subtest of its own on it, so one failing never hides the others: each starts with
// the stand-in's requests emptied, and none needs what another did.
test("an app's scripts and the home's mail", async (context) => {
  const provider = mailApps();
  const { knex, app, scripts, press } = await mailHome(context, provider, "apps-script-mail");
  const tablesBefore = await knex("app_tables").count({ n: "*" }).first();
  const behaviour = (title, check) => context.test(title, async () => {
    provider.asked.length = 0;
    await check();
  });

  await behaviour("reads the home's Gmail and Sedna in one shape, asking each provider as a button", async () => {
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
  });

  // A draft goes through the person's approval rules (the stand-in made it), and is never sent.
  await behaviour("a button's draft goes through the person's approval rules", async () => {
    assert.deepEqual(await press("reply"), { status: "done", result: { id: "d1" } });
    assert.deepEqual(provider.asked.map(({ action, input }) => [action, input]), [["mail_drafts.create", { to: ["kim@example.com"], cc: [], subject: "Re: Quote", text: "Thanks" }]]);
  });

  await behaviour("a mailbox of no provider is refused in words, asking no provider", async () => {
    await assert.rejects(press("odd_box"), { message: "Something went wrong in “Asks for the mail of a mailbox no provider has.”: a mailbox is one mail.mailboxes() gave: { provider: Gmail, Outlook, Email, Sedna, account, id }" });
    assert.deepEqual(provider.asked, [], "nothing asked of any provider");
  });

  await behaviour("a run's mail has its own allowance of connected calls", async () => {
    await assert.rejects(press("too_many"), { message: "Something went wrong in “Asks for new mail more often than a run may.”: at most 10 connected-account calls per run", code: "apps_script_failed" });
    assert.equal(provider.asked.length, 10);
  });

  // A job only reads (D-256): its mail is asked for as reading, so its draft is refused and nothing is saved.
  await behaviour("a job's mail is only read: its draft is refused", async () => {
    await knex("app_scripts").where({ app_id: app.id, key: "nightly", draft: false }).update({ next_run_at: knex.raw("now() - interval '1 minute'") });
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: async () => ({ matches: [], count: 0 }), max: 1 });
    assert.deepEqual(provider.asked.map(({ action, mode }) => [action, mode]), [["mail_account.arrived", "read"], ["mail_drafts.create", "read"]]);
    const nightly = await knex("app_script_runs").whereIn("script_id", knex("app_scripts").select("id").where({ app_id: app.id, key: "nightly" })).first("ok", "error");
    assert.deepEqual(nightly, { ok: false, error: "Error: Only a button someone presses can change anything in a connected account; a job or a screen only reads." });
  });

  // Nothing of the mail became the home's, whatever the runs above read: no table was made.
  await behaviour("nothing of the mail is kept", async () => {
    await press("check_mail");
    assert.deepEqual(await knex("app_tables").count({ n: "*" }).first(), tablesBefore);
  });
});

// Listing the mailboxes asks each provider once, and the database the same few times, however many mailboxes the home's
// accounts have: 2 accounts with 3 labels and a team, or 5 accounts with 200 labels and 50 teams.
test("listing the mailboxes asks each provider once, however many mailboxes there are", async (context) => {
  const labelled = (accounts, labels, teams) => ({
    "gmail mail_account.labels": {
      mailboxes: Array.from({ length: accounts }, (_, at) => ({
        account: `pat${at}@example.com`,
        labels: [{ id: "INBOX", name: "INBOX", system: true }, ...Array.from({ length: labels - 1 }, (__, n) => ({ id: `Label_${n}`, name: `Label ${n}` }))]
      }))
    },
    "sedna sedna_lists.teams": { result: Array.from({ length: teams }, (_, n) => ({ id: String(n + 1), name: `Team ${n + 1}` })) }
  });
  const sizes = [[2, 3, 1], [5, 200, 50]];
  const counted = [];
  for (const [index, [accounts, labels, teams]] of sizes.entries()) {
    const provider = mailApps(labelled(accounts, labels, teams));
    const { knex, press } = await mailHome(context, provider, `apps-script-mail-boxes-${index}`);
    const { answer, queries } = await queriesAndAnswer(knex, () => press("count_boxes"));
    counted.push({ answer, asked: provider.asked.map(({ app, action }) => `${app} ${action}`), queries });
  }
  const asked = ["gmail mail_account.labels", "sedna sedna_lists.teams"];
  assert.deepEqual(counted.map(({ answer, asked: made }) => [answer, made]), [
    [{ boxes: 2 * 3 + 1, problems: 2 }, asked],
    [{ boxes: 5 * 200 + 50, problems: 2 }, asked]
  ]);
  assert.equal(counted[1].queries, counted[0].queries, "the same statements at either size");
});
