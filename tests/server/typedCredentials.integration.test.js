import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { connectionsWith } from "../support/sealedValues.mjs";
import { testCredentials } from "../../packages/integrations/src/server/credentials.js";
import { INTEGRATIONS_OWNS, homeDirectory } from "../../packages/integrations/src/server/IntegrationsFeature.js";

// One connection pool for the file, closed after every test's own cleanup has run.
const knex = await connectTestDatabase();
after(() => knex.destroy());

// Typed credentials (D-93, D-257), on the disposable test database: the Test button's limit, five tests an account in ten
// minutes, is counted in PostgreSQL, so every server keeps to the same five and no server's memory grows with it, and
// the tests older than the window go as the next one is made; and a label a kind finds (a feed's name, a DAV "user at
// host") is kept to the 200 characters an account's label holds. The kinds are stand-ins: what's under test is Mercbot's.

const FIELDS = [{ id: "address", label: "Email address" }, { id: "password", label: "App password" }];
const PLUGINS = {
  email: { id: "email", name: "Email", credentials: { kind: "email", home: false, fields: FIELDS } },
  "ics-feed": { id: "ics-feed", name: "Calendar feed", credentials: { kind: "ics", home: false, fields: [{ id: "link", label: "Calendar link" }] } },
  caldav: { id: "caldav", name: "CalDAV", credentials: { kind: "caldav", home: false, fields: [{ id: "server", label: "Server" }, { id: "password", label: "App password" }] } }
};
/** The refusal past a person's tries of a typed password, `minutes` before the oldest leaves the window. */
const TRIES_FULL = (minutes) => ({
  statusCode: 429,
  code: "integrations_credentials_tests_limit",
  message: `That's 10 tries of a typed password in 10 minutes: try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`
});
const LONG_NAME = `Club calendar ${"x".repeat(300)}`;

/** A home of its own with its owner and an account of each app, and what a server builds on them; all gone after. */
async function setup(context) {
  const stamp = `${process.pid}${randomBytes(3).toString("hex")}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `tc-${stamp}`, email: `tc-${stamp}@example.com`, username: `tc${stamp}`, display_name: "Tess" })
    .returning("id");
  const ownerId = String(owner.id);
  const [home] = await knex("workspaces").insert({ slug: `tc-${stamp}`, name: "Typed", owner_user_id: ownerId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: ownerId, role_sid: "owner", status: "active" });
  // Another home of the same person, with an Email account of its own.
  const [other] = await knex("workspaces").insert({ slug: `tc2-${stamp}`, name: "Typed 2", owner_user_id: ownerId, is_personal: false }).returning("id");
  const otherHomeId = String(other.id);
  await knex("workspace_memberships").insert({ workspace_id: otherHomeId, user_id: ownerId, role_sid: "owner", status: "active" });
  const [email, feed, dav, elsewhere] = await knex("plugin_accounts").insert([
    { user_id: ownerId, workspace_id: homeId, plugin_id: "email", name: "" },
    { user_id: ownerId, workspace_id: homeId, plugin_id: "ics-feed", name: "" },
    { user_id: ownerId, workspace_id: homeId, plugin_id: "caldav", name: "" },
    { user_id: ownerId, workspace_id: otherHomeId, plugin_id: "email", name: "" }
  ]).returning("id");
  context.after(async () => {
    await knex("workspaces").whereIn("id", [homeId, otherHomeId]).del();
    await knex("users").where({ id: ownerId }).del();
  });
  const { profiles, memberships, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const tested = [];
  const signedIn = [];
  const kinds = {
    email: { name: "Email", normalize: (values) => values, test: async (values) => tested.push(values.address) && { ok: true, steps: [] } },
    ics: {
      name: "Calendar feed",
      normalize: (values) => values,
      api: (values) => values.link,
      mint: async () => ({ access: "feed", expiresAt: new Date(Date.now() + 3600000).toISOString() }),
      check: async () => ({ label: LONG_NAME, matched: [], unmatched: [], more: false })
    },
    // A kind that signs in with a typed password when it's saved, as CalDAV does.
    caldav: {
      name: "CalDAV",
      signsIn: true,
      normalize: (values) => values,
      api: (values) => values.server,
      mint: async () => ({ access: "Basic x", expiresAt: new Date(Date.now() + 3600000).toISOString() }),
      check: async ({ values }) => signedIn.push(values.server) && { label: "tess at dav.example", matched: [], unmatched: [], more: false }
    }
  };
  /** One server's way to the Test button, on its own accounts service, as each server builds it (`tests`: its handle). */
  const server = (tests = resources.credentialTests) => {
    const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
    return (accountId, options) => testCredentials(
      { accounts, pluginOf: (id) => PLUGINS[id], credentialKinds: kinds, tests, systemContext },
      accountId,
      { address: "pat@shop.example", password: "x" },
      options
    );
  };
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connections = connectionsWith({
    resources,
    accounts,
    systemContext,
    catalogue: Object.values(PLUGINS),
    env: { APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") },
    providers: {},
    isMember: async () => true,
    recordActivity: async () => {},
    credentialKinds: kinds,
    ...homeDirectory({ memberships, profiles })
  });
  const as = requestContextOptions({ user: { id: ownerId }, workspace: { id: homeId }, permissions: [] });
  const asElsewhere = requestContextOptions({ user: { id: ownerId }, workspace: { id: otherHomeId }, permissions: [] });
  const rows = (accountId) => knex("credential_tests").where({ account_id: accountId }).count("* as n").first().then((row) => Number(row.n));
  const tries = () => knex("credential_tests").where({ user_id: ownerId }).count("* as n").first().then((row) => Number(row.n));
  return {
    knex, homeId, otherHomeId, ownerId, server, connections, as, asElsewhere, tested, signedIn, rows, tries,
    credentialTests: resources.credentialTests,
    emailId: String(email.id), feedId: String(feed.id), davId: String(dav.id), elsewhereId: String(elsewhere.id)
  };
}

test("an account's five tests in ten minutes are counted for every server alike: a sixth on either is refused, nothing sent", async (context) => {
  const { server, as, tested, rows, emailId } = await setup(context);
  const [one, two] = [server(), server()];
  for (const test of [one, two, one, two, one]) assert.equal((await test(emailId, as)).ok, true);
  for (const test of [one, two]) {
    await assert.rejects(test(emailId, as), {
      // A sentence of its own has a code of its own (the person's ten tries are integrations_credentials_tests_limit).
      statusCode: 429,
      code: "integrations_credentials_account_tests_limit",
      message: "That's 5 tests in 10 minutes: wait a few minutes before testing again.",
      params: { most: 5, minutes: 10 }
    });
  }
  assert.equal(tested.length, 5, "a refused test signs in nowhere");
  assert.equal(await rows(emailId), 5, "each test made is one row, a refused one none");
});

test("tests older than ten minutes no longer count, and go as the next test is made", async (context) => {
  const { knex, homeId, server, as, rows, emailId } = await setup(context);
  await knex("credential_tests").insert(Array.from({ length: 5 }, () => ({
    workspace_id: homeId, account_id: emailId, tested_at: knex.raw("now() - interval '11 minutes'")
  })));
  assert.equal((await server()(emailId, as)).ok, true);
  assert.equal(await rows(emailId), 1, "the five old ones went");
});

test("two tests at once when an account has four keep it to five", async (context) => {
  const { knex, homeId, server, as, rows, emailId } = await setup(context);
  await knex("credential_tests").insert(Array.from({ length: 4 }, () => ({ workspace_id: homeId, account_id: emailId })));
  const answers = await Promise.allSettled([server()(emailId, as), server()(emailId, as)]);
  assert.deepEqual(answers.map((answer) => answer.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(answers.find((answer) => answer.status === "rejected").reason.code, "integrations_credentials_account_tests_limit");
  assert.equal(await rows(emailId), 5);
});

test("a label a kind finds is kept to the 200 characters an account's label holds", async (context) => {
  const { knex, connections, as, feedId } = await setup(context);
  const saved = await connections.saveCredentials(feedId, { link: "https://calendar.example/club.ics" }, as);
  assert.equal(saved.label, LONG_NAME.slice(0, 200));
  const row = await knex("plugin_accounts").where({ id: feedId }).first("label", "status");
  assert.deepEqual([row.label, row.status], [LONG_NAME.slice(0, 200), "connected"]);
});

test("a person's tries of a typed password, saves and Tests alike, are 10 in 10 minutes across their accounts and homes; the 11th is refused, saying when to try again", async (context) => {
  const { connections, server, as, asElsewhere, tested, signedIn, tries, emailId, davId, elsewhereId } = await setup(context);
  const save = (options = as) => connections.saveCredentials(davId, { server: "https://dav.example", password: "x" }, options);
  for (let made = 0; made < 4; made += 1) assert.equal((await server()(emailId, as)).ok, true);
  for (let made = 0; made < 4; made += 1) await save();
  // In another home, on another account: the same person's count.
  for (let made = 0; made < 2; made += 1) assert.equal((await server()(elsewhereId, asElsewhere)).ok, true);
  assert.equal(await tries(), 10);
  await assert.rejects(save(), TRIES_FULL(10));
  await assert.rejects(server()(elsewhereId, asElsewhere), TRIES_FULL(10));
  assert.deepEqual([tested.length, signedIn.length], [6, 4], "a refused try signs in nowhere");
  assert.equal(await tries(), 10, "a refused try is no row");
});

test("a person's tries leave the count ten minutes after each was made, and the refusal says when the oldest goes", async (context) => {
  const { knex, homeId, ownerId, server, connections, as, tries, emailId, davId } = await setup(context);
  const made = (ago, count) => knex("credential_tests").insert(Array.from({ length: count }, () => ({
    workspace_id: homeId, account_id: davId, user_id: ownerId, what: "save", tested_at: knex.raw("now() - ?::interval", [ago])
  })));
  await made("12 minutes", 3);
  await made("7 minutes 30 seconds", 1);
  await made("1 minute", 9);
  await assert.rejects(server()(emailId, as), TRIES_FULL(3));
  assert.equal(await tries(), 10, "the three older than ten minutes went");
  await connections.saveCredentials(davId, { server: "https://dav.example", password: "x" }, as).then(
    () => assert.fail("the tenth in the window refuses a save too"),
    (error) => assert.equal(error.code, "integrations_credentials_tests_limit")
  );
});

test("two tries at once at a person's ninth, on two accounts, keep them to ten", async (context) => {
  const { knex, homeId, ownerId, server, connections, as, tries, emailId, davId } = await setup(context);
  await knex("credential_tests").insert(Array.from({ length: 9 }, () => ({ workspace_id: homeId, account_id: davId, user_id: ownerId, what: "save" })));
  const answers = await Promise.allSettled([server()(emailId, as), connections.saveCredentials(davId, { server: "https://dav.example", password: "x" }, as)]);
  assert.deepEqual(answers.map((answer) => answer.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(answers.find((answer) => answer.status === "rejected").reason.code, "integrations_credentials_tests_limit");
  assert.equal(await tries(), 10);
});

// Two servers taking a try of one person at once, each on an account holding one of the person's tries from before the
// window: each try runs its first statement on credential_tests before the other goes on (as two servers can), so
// forgetting old tries inside each try's transaction would lock one account's old row, then wait for the other's
// (a database deadlock, answered as a server error). Both are counted, and the old ones go.
test("two tries at once on two accounts holding the person's old tries are both counted, never a database deadlock", async (context) => {
  const { knex, homeId, otherHomeId, ownerId, server, as, asElsewhere, tries, emailId, elsewhereId, credentialTests } = await setup(context);
  const old = (accountId, home) => ({ workspace_id: home, account_id: accountId, user_id: ownerId, what: "test", tested_at: knex.raw("now() - interval '11 minutes'") });
  await knex("credential_tests").insert([old(emailId, homeId), old(elsewhereId, otherHomeId)]);
  // Each try's first deleteWhere or lockWhere waits, once done, until the other try has made its own.
  let arrived = 0;
  let release;
  const together = new Promise((resolve) => { release = resolve; });
  const waitForTheOther = (work) => async (...args) => {
    const done = await work(...args);
    arrived += 1;
    if (arrived === 2) release();
    if (arrived <= 2) await together;
    return done;
  };
  const sideBySide = { ...credentialTests, deleteWhere: waitForTheOther(credentialTests.deleteWhere), lockWhere: waitForTheOther(credentialTests.lockWhere) };
  const answers = await Promise.allSettled([server(sideBySide)(emailId, as), server(sideBySide)(elsewhereId, asElsewhere)]);
  assert.deepEqual(answers.map((answer) => answer.status === "fulfilled" ? "counted" : answer.reason?.code || answer.reason?.message), ["counted", "counted"]);
  assert.equal(await tries(), 2, "the two old tries went, and the two new ones are counted");
});

test("saving a kind that signs in with no password (a calendar feed) is no try", async (context) => {
  const { connections, as, tries, feedId } = await setup(context);
  for (let made = 0; made < 11; made += 1) await connections.saveCredentials(feedId, { link: "https://calendar.example/club.ics" }, as);
  assert.equal(await tries(), 0);
});
