import assert from "node:assert/strict";
import test from "node:test";
import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { appsHome, appsParts, botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// Apps' scripts using connected apps (D-136), on the test database, with a stand-in for the bots' shared layer (its own
// rules are tests/server/appConnected.test.js's): who a call acts as, which apps an app may use and who chooses them,
// only a button changes anything, a screen's data has none, a public app's visitors and public apps never use them,
// limits, a draft's preview, the activity trail, and a job's person until they leave.

/**
 * The shared layer's stand-in: Gmail and Sedna exist; a draft is a change, a search a read, and sending is a change the
 * person's approval rules ask about. A bot's app_call hands it its turn's asking (`asks`), which a change is given to.
 * Each call is kept.
 */
function fakeConnected() {
  const calls = [];
  return {
    calls,
    async runConfirmed(call, appId, { actionId, args }) {
      calls.push({ person: String(resolveAuditActorId(call.context) ?? ""), app: appId, action: actionId, args, mode: "confirmed" });
      return "Sent.";
    },
    usable: (id) => ["gmail", "sedna"].includes(id),
    choices: async () => [{ id: "gmail", name: "Gmail" }],
    actions: async (_call, allowed) => allowed.map((app) => ({ app, action: "search_email", name: "Search email" })),
    async run(call, request, mode, outcome, asks = null) {
      calls.push({ person: String(resolveAuditActorId(call.context) ?? ""), app: request.app, action: request.action, mode });
      if (!request.action.startsWith("mail_drafts.")) return { mailboxes: [{ emails: [{ subject: "Server down" }] }] };
      if (mode !== "button") throw Object.assign(new Error("Only a button can change anything."), { code: "apps_connected_write_refused" });
      if (asks) return asks(request.action, { id: request.input.id, personAsked: true });
      if (request.action === "mail_drafts.send") {
        outcome.waiting.push({ actionId: request.action, args: { id: request.input.id, personAsked: true }, question: `Shall I send the draft ${request.input.id}?` });
        return { status: "waiting_for_approval" };
      }
      outcome.made.push(request.action);
      return { status: "done" };
    }
  };
}

test("connected accounts for apps' scripts", async (context) => {
  const testKnex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => testKnex.destroy());
  const connected = fakeConnected();
  // The Logic tab's list reads app_jobs, whose row rule is the bots' records' (botDirectoryOf's stand-in).
  const home = await appsHome(cleanup, {
    slug: "apps-connected",
    knex: testKnex,
    records: botDirectoryOf(testKnex),
    extras: { inputs: { "mercbot.app-connected": connected } }
  });
  const { knex, userId, workspaceId, options, workspace } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    context,
    rules: () => scripts
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), connected: () => connected });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps });
  cleanup.after(() => scripts.close());
  const actor = { type: "person", id: userId, name: "Pat" };
  await registry.createTable(actor, { key: "notes", fields: [{ key: "text", type: "text" }] }, options);
  await apps.createApp(actor, { name: "Canary" }, options);
  const appId = (await apps.find("canary", options)).id;
  // A saved script is the draft's until it's published (D-139).
  const save = async (input) => {
    const result = await scripts.save(actor, "canary", input, options);
    if (!result.errors.length) await apps.publish(actor, "canary", {}, options);
    return result;
  };
  const press = (key, input = {}, reach = null) => scripts.runNamed("action", appId, key, input, { kind: "button" }, reach, options);
  const show = (key, reach = null) => scripts.runNamed("source", appId, key, {}, { kind: "screen" }, reach, options);

  const owner = home.browser({ member: { userId, workspace } });
  const member = home.browser({ member: { userId, workspace, role: "member", permissions: [] } });
  const route = `/api/w/${workspace.slug}/apps/canary/connected-access`;

  // The scripts several subtests press, each saved by the subtest that first needs it (`ready`), so each subtest runs
  // on its own; the app allowed Gmail from the start, as the first subtest's owner chooses.
  const DRAFT_REPLY = {
    key: "draft_reply",
    kind: "action",
    summary: "Drafts a reply in Gmail",
    code: `async function main() { return await connected.run("gmail", "mail_drafts.create", { to: ["sam@example.com"], subject: "Hi" }) }`,
    tests: [{ name: "drafts", input: {}, connected: { "gmail.mail_drafts.create": { status: "done" } }, expect: { status: "done" } }]
  };
  const SEND_DRAFT = {
    key: "send_draft", kind: "action", summary: "Sends the draft",
    code: `async function main(input) { return await connected.run("gmail", "mail_drafts.send", { id: input.id }) }`,
    tests: [{ name: "asks", input: { id: "d1" }, connected: { "gmail.mail_drafts.send": { status: "waiting_for_approval" } }, expect: { status: "waiting_for_approval" } }]
  };
  const ready = async (script) => {
    if (await knex("app_scripts").where({ workspace_id: workspaceId, key: script.key }).first()) return;
    assert.deepEqual((await save(script)).errors, [], `${script.key} saved`);
  };
  await knex("apps").where({ id: appId }).update({ connected_access: JSON.stringify(["gmail"]) });

  await context.test("only owners and admins choose an app's connected accounts, refused for who they are before what they sent", async () => {
    const refusedMember = await member("PUT", route, { apps: ["nope"] });
    assert.equal(refusedMember.status, 403);
    assert.equal(refusedMember.body.code, "apps_connected_manage_forbidden", "refused for who they are, not for what they sent");
    assert.equal((await owner("PUT", route, { apps: ["nope"] })).body.code, "apps_connected_unknown");
    assert.deepEqual((await owner("PUT", route, { apps: ["gmail", "gmail"] })).body, { allowed: ["gmail"] });
    const tab = await member("GET", `/api/w/${workspace.slug}/apps/canary/scripts`);
    assert.deepEqual(tab.body.connected, { allowed: ["gmail"], choices: [{ id: "gmail", name: "Gmail" }], isPublic: false });
    const trail = await knex("audit_events").where({ workspace_id: workspaceId, action: "schema" }).orderBy("id", "desc").first();
    assert.deepEqual(trail.changes, { connectedAccess: ["gmail"] });
  });

  await context.test("a script's test answers its connected calls, and one it doesn't answer fails", async () => {
    const draft = DRAFT_REPLY;
    const unanswered = await save({ ...draft, tests: [{ name: "no answer", input: {}, expect: { status: "done" } }] });
    assert.deepEqual(unanswered.results.map((result) => [result.passed, result.error]), [[false, "Error: no connected answer for gmail.mail_drafts.create in this test"]]);
    assert.deepEqual((await save(draft)).errors, []);
  });

  await context.test("a button changes, as the member who pressed it, in the app's activity naming them", async () => {
    await ready(DRAFT_REPLY);
    assert.deepEqual(await press("draft_reply"), { status: "done" });
    assert.deepEqual(connected.calls.at(-1), { person: userId, app: "gmail", action: "mail_drafts.create", mode: "button" });
    const change = await knex("audit_events").where({ workspace_id: workspaceId, action: "connected" }).first();
    assert.deepEqual(change.changes.connected, { app: "gmail", action: "mail_drafts.create", made: ["mail_drafts.create"], person: userId });
    assert.equal(change.via.script, "draft_reply");
  });

  await context.test("a change the person's approval rules ask about waits for their yes, and is made once", async () => {
    assert.deepEqual((await save(SEND_DRAFT)).errors, []);
    const out = { confirms: [] };
    assert.deepEqual(await scripts.runNamed("action", appId, "send_draft", { id: "d1" }, { kind: "button" }, null, options, out), { status: "waiting_for_approval" });
    assert.deepEqual(out.confirms.map((confirm) => confirm.question), ["Shall I send the draft d1?"]);
    const kept = await knex("app_connected_confirms").where({ id: out.confirms[0].id }).first();
    assert.deepEqual([String(kept.user_id), kept.plugin_id, kept.action_id, kept.script_key, kept.used_at], [userId, "gmail", "mail_drafts.send", "send_draft", null]);
    const changesSoFar = async () => Number((await knex("audit_events").where({ workspace_id: workspaceId, action: "connected" }).count("* as n").first()).n);
    const before = await changesSoFar();
    await assert.rejects(press("send_draft", { id: "d1" }), { message: "Something went wrong in “Sends the draft”: this change needs its person to confirm it, which only a button on a screen can ask", code: "apps_script_failed" }, "a run that can't ask doesn't keep it");
    const someoneElse = home.memberOptions("999999", workspace);
    await assert.rejects(scripts.confirmConnected(appId, out.confirms[0].id, someoneElse), { code: "apps_connected_confirm_gone" }, "theirs alone");
    const confirmed = await owner("POST", `/api/w/${workspace.slug}/apps/canary/connected-confirm/${out.confirms[0].id}`);
    assert.deepEqual([confirmed.status, confirmed.body], [200, { done: "Sent." }]);
    assert.deepEqual(connected.calls.at(-1), { person: userId, app: "gmail", action: "mail_drafts.send", args: { id: "d1", personAsked: true }, mode: "confirmed" });
    assert.equal(await changesSoFar(), before + 1, "the confirmed change is in the app's activity");
    await assert.rejects(scripts.confirmConnected(appId, out.confirms[0].id, options), { code: "apps_connected_confirm_gone" }, "made once");
  });

  // D-164 with D-136: a bot's app_call of an action asks first as a pressed button does, on a card in its chat; the
  // turn's asking is handed to the script's connected calls, so a change waiting for the person isn't refused.
  await context.test("a bot's app_call hands its script's connected change to the bot's turn to ask, never refused for want of a screen", async () => {
    assert.deepEqual((await save({
      key: "send_tool", kind: "action", summary: "Sends a draft for the app's bot",
      settings: { tool: { description: "Sends a saved draft by its id", input: { id: "string" }, writes: true } },
      code: `async function main(input) { return await connected.run("gmail", "mail_drafts.send", { id: input.id }) }`,
      tests: [{ name: "asks", input: { id: "d2" }, connected: { "gmail.mail_drafts.send": { status: "waiting_for_approval" } }, expect: { status: "waiting_for_approval" } }]
    })).errors, []);
    const asked = [];
    const asks = async (actionId, args) => {
      asked.push({ actionId, args });
      return { status: "waiting_for_approval", note: "Nothing has been done yet." };
    };
    const called = await scripts.runTool("canary", "send_tool", { id: "d2" }, { kind: "bot", botId: "1" }, options, { asks });
    assert.deepEqual(called.value, { status: "waiting_for_approval", note: "Nothing has been done yet." });
    assert.deepEqual(asked, [{ actionId: "mail_drafts.send", args: { id: "d2", personAsked: true } }]);
    assert.deepEqual(connected.calls.at(-1), { person: userId, app: "gmail", action: "mail_drafts.send", mode: "button" });
  });

  await context.test("a change not confirmed within its time can't be, and is cleared", async () => {
    await ready(SEND_DRAFT);
    const stale = { confirms: [] };
    await scripts.runNamed("action", appId, "send_draft", { id: "d2" }, { kind: "button" }, null, options, stale);
    await knex("app_connected_confirms").where({ id: stale.confirms[0].id }).update({ created_at: new Date(Date.now() - 20 * 60 * 1000) });
    await assert.rejects(scripts.confirmConnected(appId, stale.confirms[0].id, options), { code: "apps_connected_confirm_gone" }, "too late");
    await scripts.prune();
    assert.equal(await knex("app_connected_confirms").where({ id: stale.confirms[0].id }).first(), undefined, "cleared once stale");
  });

  // A screen's data runs as whoever opens it and can write what it reads into shared records, so an app one member
  // writes could copy another's mail into a table everyone sees: data scripts get no connected apps (D-136, amended).
  await context.test("a screen's data script that uses connected accounts is refused when saved, saying where they belong", async () => {
    const saved = await save({
      key: "urgent", kind: "source", summary: "urgent",
      code: `async function main() { return (await connected.run("gmail", "search_email", { query: "is:unread" })).mailboxes[0].emails }`,
      tests: [{ name: "runs", input: {}, connected: { "gmail.search_email": { mailboxes: [{ emails: [] }] } }, expect: [] }]
    });
    assert.deepEqual(saved.errors, [{
      path: "code",
      message: "a screen's data can't use connected accounts: it runs as whoever opens the screen. Read them in a button's script or a job instead."
    }]);
  });

  await context.test("a screen's data script has no connected accounts at all", async () => {
    assert.deepEqual((await save({
      key: "peek_source", kind: "source", summary: "peek",
      code: `async function main() { return typeof globalThis["conn" + "ected"] }`,
      tests: [{ name: "t", input: {}, expect: "undefined" }]
    })).errors, []);
    assert.equal(await show("peek_source"), "undefined");
  });

  await context.test("a script uses only the apps its owners allowed, at most 5 calls a run", async () => {
    for (const [key, code] of [
      ["sedna_read", `async function main() { return await connected.run("sedna", "sedna_messages.recent", {}) }`],
      ["chatty", `async function main() { for (let i = 0; i < 6; i += 1) await connected.actions(); return 1 }`]
    ]) {
      const answers = { "sedna.sedna_messages.recent": [], actions: [] };
      assert.deepEqual((await save({ key, code, kind: "action", summary: key, tests: [{ name: "runs", input: {}, connected: answers, expect: key === "chatty" ? 1 : [] }] })).errors, [], key);
    }
    await assert.rejects(press("sedna_read"), { message: "Something went wrong in “sedna_read”: this app may not use sedna: the home's owners and admins allow connected accounts in the app's Logic tab", code: "apps_script_failed" });
    await assert.rejects(press("chatty"), { message: "Something went wrong in “chatty”: at most 5 connected-account calls per run", code: "apps_script_failed" });
  });

  await context.test("rules on saving and formula functions have no connected accounts", async () => {
    const rule = await scripts.save(actor, "canary", {
      key: "peek_rule", kind: "rule", summary: "peek", settings: { table: "notes", on: ["create"] },
      code: `async function main() { await connected.actions(); return {} }`,
      tests: [{ name: "t", input: { action: "create", record: {} }, expect: {} }]
    }, options);
    assert.deepEqual(rule.results.map((result) => [result.passed, result.error]), [[false, "ReferenceError: 'connected' is not defined"]], "a rule runs on every save, by anyone");
    const formula = await scripts.save(actor, "canary", {
      key: "peek_fn", kind: "function", summary: "peek", settings: { params: [] },
      code: "function main() { return typeof connected }",
      tests: [{ name: "t", input: [], expect: "undefined" }]
    }, options);
    assert.deepEqual(formula.errors, [], "a formula function sees no connected at all");
  });

  await context.test("a public app's visitors never reach connected accounts, and an app that uses them is never public", async () => {
    await ready(DRAFT_REPLY);
    await assert.rejects(press("draft_reply", {}, { visitor: { signedIn: false, email: "" }, access: {} }), { message: "Something went wrong in “Drafts a reply in Gmail”: connected accounts are for the home's people: a public app's visitors can't use them", code: "apps_script_failed" });
    await assert.rejects(apps.setPublic(actor, "canary", true, options), { code: "apps_connected_public" });
    await assert.rejects(
      knex("apps").where({ id: appId }).update({ public_at: new Date() }),
      /ck_apps_connected_internal/u,
      "the database keeps it too, whichever is set first"
    );
    await knex("apps").where({ id: appId }).update({ connected_access: JSON.stringify([]), public_at: new Date() });
    assert.equal((await owner("PUT", route, { apps: ["gmail"] })).body.code, "apps_connected_public");
    await knex("apps").where({ id: appId }).update({ public_at: null, connected_access: JSON.stringify(["gmail"]) });
  });

  await context.test("a draft's preview pretends a button's change, naming what it would do", async () => {
    await ready(DRAFT_REPLY);
    const practice = { simulated: [] };
    assert.deepEqual(await press("draft_reply", {}, { practice }), { simulated: true });
    assert.deepEqual(practice.simulated, [{ connected: { app: "gmail", action: "mail_drafts.create" }, script: "draft_reply" }]);
    assert.equal(connected.calls.at(-1).mode, "read", "the preview's call couldn't change anything");
  });

  await context.test("the access check reads the app once a run, however many calls or allowed apps", async () => {
    await save({ key: "once", kind: "action", summary: "once", code: `async function main() { await connected.actions(); return 1 }`, tests: [{ name: "t", input: {}, connected: { actions: [] }, expect: 1 }] });
    await save({ key: "five", kind: "action", summary: "five", code: `async function main() { for (let i = 0; i < 5; i += 1) await connected.actions(); return 1 }`, tests: [{ name: "t", input: {}, connected: { actions: [] }, expect: 1 }] });
    const appReads = (key) => queriesDuring(knex, () => press(key), { matching: /from "apps"/u });
    assert.equal(await appReads("once"), 1, "the app's allowed list, read once");
    assert.equal(await appReads("five"), await appReads("once"));
    const allQueries = (key) => queriesDuring(knex, () => press(key));
    const withOne = await allQueries("once");
    const fifty = ["gmail", ...Array.from({ length: 49 }, (_, index) => `app${index}`)];
    await knex("apps").where({ id: appId }).update({ connected_access: JSON.stringify(fifty) });
    assert.equal(await allQueries("once"), withOne, "a run reads the same whether 1 or 50 apps are allowed");
    await knex("apps").where({ id: appId }).update({ connected_access: JSON.stringify(["gmail"]) });
  });

  await context.test("a job reads as its person, and uses none once they leave until switched on again", async () => {
    assert.deepEqual((await save({
      key: "morning", kind: "job", summary: "Reads the inbox", settings: { every: "day", at: "07:00", timeZone: "Europe/Rome" },
      code: `async function main() { return (await connected.run("gmail", "search_email", {})).mailboxes.length }`,
      tests: [{ name: "reads", input: {}, connected: { "gmail.search_email": { mailboxes: [] } }, expect: 0 }]
    })).errors, []);
    const job = await knex("app_scripts").where({ workspace_id: workspaceId, key: "morning" }).first();
    assert.equal(String(job.runs_as_user_id), userId);
    const runJob = async () => {
      await knex("app_scripts").where({ id: job.id }).update({ next_run_at: new Date(Date.now() - 1000) });
      await scripts.runDue({ matchChanges: watches.matchChanges });
      return knex("app_script_runs").where({ script_id: job.id }).orderBy("id", "desc").first();
    };
    assert.equal((await runJob()).ok, true);
    assert.deepEqual(connected.calls.at(-1), { person: userId, app: "gmail", action: "search_email", mode: "read" });
    await scripts.forgetPerson(userId, home.job);
    assert.equal((await knex("app_scripts").where({ id: job.id }).first()).runs_as_user_id, null);
    assert.equal((await runJob()).error, "Error: this job has no person to use connected accounts as (they left the home): switch it off and on again to run it as you");
    await scripts.setEnabled(actor, "canary", "morning", true, options);
    assert.equal(String((await knex("app_scripts").where({ id: job.id }).first()).runs_as_user_id), userId);
    assert.equal((await runJob()).ok, true);
  });
});
