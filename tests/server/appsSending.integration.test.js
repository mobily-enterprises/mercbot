import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";

// Sending without a button press (D-137), on the test database: nothing goes until an owner or admin switches it on for
// the app (a mailbox for email), each kind within the app's daily limit, counted in the database; a job sends with
// notify.member and notify.email; a public form's onSubmit emails the visitor and tells the owners, at most 3 emails a
// day to one address, its record kept whatever happens; each send is in the activity. The bots' part is a stand-in.

test("an app's sends without a button press", async (context) => {
  // Today stands still: the daily limits count by the day, and so do the counts this test makes.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-sending" });
  const { knex, options } = home;
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  const ctx = home.ctx(owner);
  const sent = { notices: [], emails: [] };
  const bots = {
    mailboxes: async () => [{ id: "9", app: "gmail", address: "office@acme.example" }],
    members: async () => [String(home.userId), "8"],
    managers: async () => [String(home.userId)],
    notifyMembers: async (_call, notice) => sent.notices.push(notice),
    sendEmail: async (_call, mail) => {
      sent.emails.push(mail);
      return { simulated: true };
    }
  };
  let scripts = null;
  const { resources, repository, registry, gate, apps, practices, systemContext, roleOf } = appsParts(home, {
    context,
    rules: () => scripts
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [], connected: () => bots });
  cleanup.after(() => scripts.close());
  const runtime = createRuntime({ apps, gate, scripts, practices });
  const { sending } = scripts;
  await registry.createTable(owner, { key: "signups", fields: [{ key: "name", type: "text" }, { key: "email", type: "email" }] }, options);
  await apps.createApp(owner, { name: "Events" }, options);
  const app = () => apps.find("events", options);
  const code = async (work) => (await work.catch((error) => error)).code;

  // ---- Nothing until an owner or admin switches it on ----
  const mail = { to: "sam@example.com", subject: "Reminder", text: "Tomorrow at 9." };
  await context.test("nothing is sent until an owner or admin switches it on", async () => {
    assert.equal(await code(sending.email(ctx, await app(), mail)), "apps_email_off");
    assert.equal(await code(sending.notify(ctx, await app(), { to: "owners", text: "Hi" })), "apps_notify_off");
  });
  await context.test("switching email on needs a known mailbox", async () => {
    assert.equal(await code(sending.choose(owner, await app(), { email: true }, options)), "apps_sending_mailbox_missing");
    // An app sends from any of the home's mailboxes (appMessages.js mailboxes: Gmail, Outlook and Email (any provider)).
    await assert.rejects(sending.choose(owner, await app(), { email: true, account: "77" }, options), {
      statusCode: 400,
      code: "apps_sending_mailbox_unknown",
      message: "That mailbox isn't one of the home's connected Gmail, Outlook or Email (any provider) accounts."
    });
  });
  await context.test("a daily limit of 500 is taken, and 501 refused", async () => {
    assert.deepEqual(await sending.choose(owner, await app(), { notify: true, daily: 500 }, options), { notify: true, email: false, account: null, daily: 500 });
    assert.equal((await app()).sending.daily, 500, "kept as the app's");
    await assert.rejects(sending.choose(owner, await app(), { notify: true, daily: 501 }, options), {
      statusCode: 400,
      code: "apps_sending_daily_invalid",
      message: "The daily limit is 1 to 500."
    });
    assert.equal((await app()).sending.daily, 500, "501 isn't kept");
  });
  await sending.choose(owner, await app(), { notify: true, email: true, account: "9", daily: 3 }, options);

  // ---- Within the daily limit, counted in the database; members only; a send costs the same after a year of sends ----
  await context.test("an email goes once it's switched on", async () => {
    assert.deepEqual(await sending.email(ctx, await app(), mail), { sent: 1, logged: true });
  });
  const later = (to) => queriesDuring(knex, async () => sending.email(ctx, await app(), { ...mail, to }));
  await context.test("a send reads the same with a year of earlier counts", async () => {
    const second = await later(["a@example.com", "B@Example.com"]);
    const events = await app();
    const days = Array.from({ length: 365 }, (_, index) => new Date(Date.now() - (index + 1) * 86_400_000).toISOString().slice(0, 10));
    await knex("app_send_counts").insert(days.flatMap((day) => ["email", "notice", "to:sam@example.com"].map((what) => ({ workspace_id: home.workspaceId, app_id: events.id, day, what, count: 9 }))));
    assert.equal(await later("c@example.com"), second, "a send reads the same with 1,095 earlier counts");
  });
  await context.test("an email past the app's daily limit is refused", async () => {
    assert.equal(await code(sending.email(ctx, await app(), mail)), "apps_send_limit", "the fourth of a limit of 3");
    assert.deepEqual(sent.emails.map((each) => [each.account, each.to]), [["9", ["sam@example.com"]], ["9", ["a@example.com", "b@example.com"]], ["9", ["c@example.com"]]]);
  });
  await context.test("a notice goes only to someone in the home", async () => {
    assert.equal(await code(sending.notify(ctx, await app(), { to: "99", text: "Hi" })), "apps_notify_invalid", "not in the home");
    await sending.notify(ctx, await app(), { to: "owners", text: "New booking" });
    assert.deepEqual(sent.notices.at(-1), { userIds: [String(home.userId)], text: "From Events: New booking" });
  });
  await context.test("today's counts are the app's sends today", async () => {
    assert.deepEqual(await sending.today(await app(), options), { notices: 1, emails: 3 });
  });

  await context.test("a job sends with notify.member, and its email is refused while email is off", async () => {
    // ---- A job sends with notify.member and notify.email ----
    await sending.choose(owner, await app(), { notify: true, email: false, daily: 50 }, options);
    const job = `async function main() {
      await notify.member({ to: "owners", text: "Daily summary ready" });
      await notify.email({ to: "sam@example.com", subject: "Summary", text: "x" });
      return {};
    }`;
    assert.deepEqual((await scripts.save(owner, "events", {
      key: "daily_summary", kind: "job", summary: "Sends the summary", settings: { every: "day", at: "07:00" }, code: job,
      tests: [{ name: "sends", input: {}, notify: { member: { notified: 1 }, email: { sent: 1 } }, expect: {} }]
    }, options)).errors, []);
    await apps.publish(owner, "events", {}, options);
    await knex("app_scripts").where({ workspace_id: home.workspaceId, key: "daily_summary", draft: false }).update({ next_run_at: new Date(Date.now() - 1000) });
    await scripts.runDue({ matchChanges: async () => [] });
    assert.equal(sent.notices.at(-1).text, "From Events: Daily summary ready", "the job's notice went");
    const [run] = await knex("app_script_runs").join("app_scripts", "app_scripts.id", "app_script_runs.script_id").where({ "app_scripts.workspace_id": home.workspaceId, "app_scripts.key": "daily_summary" }).select("app_script_runs.error");
    assert.equal(run.error, "Error: This app may not send email: an owner or admin switches it on, with a mailbox, in the app's Logic tab.", "its email was refused: email is off");
  });

  // ---- A public form's onSubmit: the visitor's email at most 3 a day; the owners told; the record kept ----
  await sending.choose(owner, await app(), { notify: true, email: true, account: "9", daily: 50 }, options);
  const definition = {
    home: "signup",
    screens: {
      signup: {
        public: true,
        content: [{
          type: "form",
          table: "signups",
          fields: ["name", "email"],
          buttons: [{ type: "button", label: "Sign up", do: [{ create: { table: "signups", values: "=form.values" } }] }],
          onSubmit: [
            { email: { to: "=record.email", subject: "You're in", text: '="See you there, " + record.name' } },
            { notify: { to: "owners", text: '="New sign-up: " + record.name' } }
          ]
        }]
      }
    },
    public: { home: "signup", tables: { signups: { can: ["create"], write: ["name", "email"] } } }
  };
  assert.deepEqual((await apps.saveDraft(owner, "events", definition, "", options)).errors, []);
  await apps.publish(owner, "events", {}, options);
  const visitor = { signedIn: false, email: "" };
  const visitorCtx = { options: home.job, actor: { type: "visitor", id: null, name: "Events (public form)" }, visitor, access: compile(definition, await registry.loadTables(options), visitor) };
  const appId = (await app()).id;
  const press = (name) => runtime.action(visitorCtx, { slug: appId, screen: "signup", path: "content/0/buttons/0/do", values: { name, email: "Ana@Example.com" } });
  const before = sent.emails.length;
  await context.test("a public form emails the visitor at most 3 times a day", async () => {
    for (const name of ["Ana", "Ana 2", "Ana 3", "Ana 4"]) await press(name);
    assert.deepEqual(sent.emails.slice(before).map((each) => [each.to, each.subject, each.text]), [
      [["ana@example.com"], "You're in", "See you there, Ana"],
      [["ana@example.com"], "You're in", "See you there, Ana 2"],
      [["ana@example.com"], "You're in", "See you there, Ana 3"]
    ], "one address at most 3 times a day");
  });
  await context.test("a public form tells the owners of each sign-up", async () => {
    assert.equal(sent.notices.at(-1).text, "From Events: New sign-up: Ana 4", "the owners are told each time");
  });
  await context.test("a public form keeps every sign-up", async () => {
    assert.equal((await gate.read(ctx, "signups", { page: { size: 10 } })).records.length, 4, "every sign-up is kept");
  });
  await context.test("each send is in the activity, with how many it went to, and no refused one", async () => {
    const activity = await knex("audit_events").where({ workspace_id: home.workspaceId, action: "sent" }).whereRaw("changes->'sent'->>'app' = ?", ["Events"]).orderBy("id").select("changes");
    const email = (to, subject) => ({ app: "Events", kind: "email", to, subject, logged: true });
    const notice = { app: "Events", kind: "notice", to: 1 };
    const signUp = [email(1, "You're in"), notice];
    assert.deepEqual(activity.map((row) => row.changes.sent), [
      email(1, "Reminder"), email(2, "Reminder"), email(1, "Reminder"), notice, notice, ...signUp, ...signUp, ...signUp, notice
    ], "each send is in the activity, with how many it went to, and no refused one");
  });
});

test("an app's daily send limit counts the home's day, in its time zone, and answers 429 past it", async (context) => {
  // 20:00 UTC on 3 December is 09:00 on 4 December in Auckland (UTC+13 in summer).
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T20:00:00Z") });
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-sending-day" });
  const { knex, options } = home;
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  const ctx = home.ctx(owner);
  const bots = { mailboxes: async () => [{ id: "9", app: "gmail", address: "office@acme.example" }], sendEmail: async () => ({ simulated: true }) };
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context });
  const scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [], connected: () => bots });
  cleanup.after(() => scripts.close());
  await createHomeZone({ resources }).chooseZone(owner, "Pacific/Auckland", options);
  await apps.createApp(owner, { name: "Reminders" }, options);
  const app = () => apps.find("reminders", options);
  await scripts.sending.choose(owner, await app(), { email: true, account: "9", daily: 1 }, options);
  const mail = { to: "sam@example.com", subject: "Reminder", text: "Tomorrow at 9." };
  const limit = { statusCode: 429, code: "apps_send_limit", message: "This app has sent its 1 email for today." };

  assert.deepEqual(await scripts.sending.email(ctx, await app(), mail), { sent: 1, logged: true });
  const counted = await knex("app_send_counts").where({ workspace_id: home.workspaceId, what: "email" }).select(knex.raw("to_char(day, 'YYYY-MM-DD') as day"));
  assert.deepEqual(counted.map((row) => row.day), ["2026-12-04"], "counted on the home's day");
  await assert.rejects(scripts.sending.email(ctx, await app(), mail), limit);
  // 10:00 UTC on 4 December: a new UTC day, still 4 December (23:00) in Auckland.
  context.mock.timers.setTime(new Date("2026-12-04T10:00:00Z").getTime());
  await assert.rejects(scripts.sending.email(ctx, await app(), mail), limit, "the home's day hasn't ended");
  // 11:30 UTC is 00:30 on 5 December in Auckland: a new day for the home.
  context.mock.timers.setTime(new Date("2026-12-04T11:30:00Z").getTime());
  assert.deepEqual(await scripts.sending.email(ctx, await app(), mail), { sent: 1, logged: true });
});

test("an app's daily limit on notices counts each person a notice reaches", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-sending-people" });
  const { options } = home;
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  const notices = [];
  const bots = {
    members: async () => [String(home.userId), "8", "9"],
    notifyMembers: async (_call, notice) => notices.push(notice.userIds)
  };
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context });
  const scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [], connected: () => bots });
  cleanup.after(() => scripts.close());
  await apps.createApp(owner, { name: "Rota" }, options);
  const app = () => apps.find("rota", options);
  await scripts.sending.choose(owner, await app(), { notify: true, daily: 3 }, options);
  const ctx = home.ctx(owner);

  assert.deepEqual(await scripts.sending.notify(ctx, await app(), { to: [String(home.userId), "8"], text: "Your shift" }), { notified: 2 });
  await assert.rejects(scripts.sending.notify(ctx, await app(), { to: ["8", "9"], text: "Your shift" }), {
    statusCode: 429,
    code: "apps_send_limit",
    message: "This app has sent its 3 notices for today."
  }, "two more people would make 4 of 3");
  assert.deepEqual(await scripts.sending.notify(ctx, await app(), { to: "9", text: "Your shift" }), { notified: 1 }, "one more makes 3");
  assert.deepEqual(notices, [[String(home.userId), "8"], ["9"]]);
  assert.deepEqual(await scripts.sending.today(await app(), options), { notices: 3, emails: 0 });
});

test("two sends at once for the last of an app's daily limit: one goes, the other is refused 429", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-sending-race" });
  const { options } = home;
  const owner = { type: "person", id: String(home.userId), name: "Pat" };
  const emails = [];
  const bots = {
    mailboxes: async () => [{ id: "9", app: "gmail", address: "office@acme.example" }],
    sendEmail: async (_call, mail) => {
      emails.push(mail.to);
      return { simulated: true };
    }
  };
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context });
  const scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [], connected: () => bots });
  cleanup.after(() => scripts.close());
  await apps.createApp(owner, { name: "Alerts" }, options);
  const app = await apps.find("alerts", options);
  await scripts.sending.choose(owner, app, { email: true, account: "9", daily: 2 }, options);
  const ctx = home.ctx(owner);
  const send = (to) => scripts.sending.email(ctx, { ...app, sending: { email: true, account: "9", daily: 2 } }, { to, subject: "Alert", text: "x" });
  // Today's count is a row already: the two sends below each read it, so only its lock keeps them from both counting 2.
  await send("first@example.com");

  const outcomes = await Promise.allSettled([send("a@example.com"), send("b@example.com")]);
  assert.deepEqual(outcomes.map((outcome) => outcome.status).sort(), ["fulfilled", "rejected"]);
  const refusal = outcomes.find((outcome) => outcome.status === "rejected").reason;
  assert.deepEqual([refusal.statusCode, refusal.code, refusal.message], [429, "apps_send_limit", "This app has sent its 2 emails for today."]);
  assert.equal(emails.length, 2, "the first, then only one of the two");
  assert.deepEqual(await scripts.sending.today(app, options), { notices: 0, emails: 2 });
});
