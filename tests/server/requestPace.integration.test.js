import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { z } from "zod";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { startFakeSedna } from "../support/fakeSedna.mjs";
import { buildSednaTools } from "../../packages/bots/src/server/sednaTools.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { connectionsWith } from "../support/sealedValues.mjs";
import { createFeedPositions } from "../../packages/integrations/src/server/feedPositions.js";
import { INTEGRATIONS_OWNS, homeDirectory } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createSednaCredentials } from "../../packages/integrations/src/server/sednaCredentials.js";

// Each connected account's requests in its Request pace (D-96), through the whole chain against the disposable test
// database and the stand-in Sedna (fakeSedna.mjs), which keeps Sedna's rate limit when `state.window` names one: a busy
// Sedna answers once, and nothing more reaches it while it asked to wait; matching a home's people costs Sedna the pages
// of its users, not a request per person; and the pace an account never chose is Normal, its turns spaced by Normal's
// share of Sedna's published limit (plugins/sedna/plugin.json). The pace's waits and Sedna's window pass on one clock the
// test moves (moduleClock on appRequests.js, the stand-in's `now`), never in real time.
const VAULT = randomBytes(32).toString("base64");
const MANAGE = ["workspace.settings.update"];

// One connection and the integrations' handles for the file, stopped after every test's own cleanup has run: each test
// has its own stand-in Sedna, home, people and account, and its own connections on them.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { profiles, memberships, features } = await ownedHandles(knex, fileCleanup, { "mercbot.integrations": INTEGRATIONS_OWNS });
const { resources, systemContext } = features["mercbot.integrations"];
const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
const catalogue = (await loadCatalogue()).filter((entry) => entry.id === "sedna");

/**
 * A home whose owner, Pat, is Sedna's user 201 by email, with `members` more people Sedna doesn't know, and its Sedna
 * account, not connected yet, which never chose a pace.
 */
async function setup(context, { members = 0, now } = {}) {
  const cleanup = cleanupStack(context);
  const sedna = await startFakeSedna(now ? { now } : {});
  cleanup.after(() => sedna.close());
  const made = { homeId: "", ids: [] };
  /** The home and its people gone, so another home's Pat can sign in with the same address. */
  const clear = async () => {
    if (made.homeId) await knex("workspaces").where({ id: made.homeId }).del();
    if (made.ids.length) await knex("users").whereIn("id", made.ids).del();
  };
  cleanup.after(clear);
  const stamp = newStamp();
  const people = [{ name: "pat", email: "pat@acme.example" }, ...Array.from({ length: members }, (_, at) => ({ name: `m${at}`, email: `m${at}-${stamp}@home.example` }))];
  // Made without their own cleanup: `clear` removes them.
  const ids = await newPeople({ knex }, people, { stamp });
  made.ids = ids;
  const [pat] = ids;
  const { homeId } = await newHome({ knex }, pat, { members: ids.slice(1), name: "Shipping", slug: "pace", stamp });
  made.homeId = homeId;
  const [account] = await knex("plugin_accounts").insert({ user_id: pat, workspace_id: homeId, plugin_id: "sedna", name: "" }).returning("*");

  // As the feature makes them: with each person's place in Sedna's feed (D-225).
  const connections = {
    ...connectionsWith({
      resources,
      accounts,
      catalogue,
      systemContext,
      env: { APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT },
      providers: {},
      isMember: async () => true,
      recordActivity: async () => {},
      credentialKinds: { sedna: createSednaCredentials({ standIn: sedna.url }) },
      ...homeDirectory({ memberships, profiles })
    }),
    ...createFeedPositions({ accounts, feeds: resources.pluginAccountFeeds })
  };
  const as = (id, manage = false) => requestContextOptions({ user: { id }, workspace: { id: homeId }, permissions: manage ? MANAGE : [] });
  const good = { tenant: "acme", clientId: sedna.clientId, clientSecret: sedna.clientSecret };
  return { knex, sedna, connections, accounts, account, pat, as, good, clear };
}

/** Pat's bot's Sedna tools for one reply, as a bot gets them. */
function patBot({ connections, accounts, pat, as }) {
  const integrations = {
    reachableAccounts: async (call) => (await accounts.reachable(call)).filter((entry) => entry.pluginId === "sedna" && entry.status === "connected"),
    connections
  };
  return buildSednaTools({
    appFor: () => ({ integrations, reach: { userId: pat, personal: true }, call: as(pat) }),
    attempt: async () => ({ error: "No changes in this test." }),
    attempted: [],
    files: { store: {} },
    place: {},
    keep: async () => {
      throw new Error("No files are kept in this test.");
    },
    after: [],
    removed: [],
    failed: (error) => {
      if (error?.constructor?.name === "ConnectedAppError" || error?.statusCode) return { error: error.message };
      throw error;
    },
    statusLine: z.string().optional(),
    inTime: (work) => work,
    untrustedMail: (text) => `<<${text}>>`
  });
}

const apiCalls = (sedna) => sedna.requests.filter((entry) => entry.route.startsWith("/2019-01-01/")).length;

/** `work` run to its end, the clock moved on to each wait the pacer begins meanwhile, at its length. */
async function paced(clock, work) {
  let done = false;
  const running = work().finally(() => {
    done = true;
  });
  while (!done) {
    if (clock.timeouts()) await clock.advance(Math.min(...[...clock.pending].map((timer) => timer.at)) - clock.now());
    else await new Promise((resolve) => setImmediate(resolve));
  }
  return running;
}

test("a busy Sedna answers once: the read stops and says when to try again, and nothing more reaches Sedna meanwhile", async (context) => {
  // The pacer's clock (its Date.now and its waits), and the stand-in's, are one the test moves.
  const clock = moduleClock(context, "integrations/src/server/appRequests.js", { dates: true });
  const start = Date.now();
  const setUp = await setup(context, { now: () => start + clock.now() });
  const { knex, sedna, connections, account, pat, as, good } = setUp;
  // Pat chose Gentle in Connect apps, so the read's requests wait their turns.
  await knex("plugin_accounts").where({ id: account.id }).update({ pace: "gentle" });
  await connections.saveCredentials(account.id, good, as(pat, true));
  // Pat has looked at their recent mail before (D-225); then a morning's mail in Pat's team, and Sedna taking 8 requests
  // a minute from these credentials (the organisation's other programs use the rest).
  const bot = patBot(setUp);
  await paced(clock, () => bot.sednaMessages.execute({ action: "recent" }));
  for (let at = 0; at < 30; at += 1) sedna.receive({ subject: `Fixture ${at}` });
  sedna.state.window = { requests: 8, ms: 60000 };
  const before = clock.now();

  const recent = await paced(clock, () => bot.sednaMessages.execute({ action: "recent", limit: 25 }));
  context.diagnostic(`recent with Sedna busy: ${apiCalls(sedna)} API requests in all, ${sedna.state.refused} answered 429, ${clock.now() - before} ms of turns`);
  // Gentle lets 5 go at once, then one every 200 ms; the first look used the 5, so each of these 9 (8 taken, the 9th
  // refused) waited its turn, on the test's clock.
  assert.equal(clock.now() - before, 1800, "9 turns of 200 ms, waited on the test's clock");
  assert.equal(sedna.state.refused, 1, "Sedna said it was busy once, and was asked nothing more");
  // Sedna's window frees a request 60 seconds after the first of the 8, which went 1.6 seconds before the one refused.
  assert.equal(recent.error, "Sedna is busy: try again in 59 seconds. Nothing was done.", "the reply says so, with no messages silently left out");

  const sent = apiCalls(sedna);
  const read = await paced(clock, () => bot.sednaMessages.execute({ action: "read", id: "1003" }));
  assert.equal(read.error, "Sedna is busy: try again in 59 seconds. Nothing was done.");
  assert.equal(apiCalls(sedna), sent, "while Sedna asked to wait, no request reached it");
  assert.equal(sedna.state.refused, 1);
});

test("matching a home's people costs Sedna the pages of its users, not a request per person", async (context) => {
  const counts = {};
  for (const members of [5, 40]) {
    const { sedna, connections, account, pat, as, good, clear } = await setup(context, { members });
    sedna.addUsers(145);
    const before = apiCalls(sedna);
    const saved = await connections.saveCredentials(account.id, good, as(pat, true));
    assert.equal(saved.unmatched.length, members, "the people Sedna doesn't know are listed");
    const connect = apiCalls(sedna) - before;
    const shown = (await connections.appPeople(account.id, as(pat, true))).people;
    assert.equal(shown.find((entry) => entry.id === pat).via, "email");
    counts[members] = { connect, people: apiCalls(sedna) - before - connect };
    await clear();
  }
  context.diagnostic(`Sedna requests for a home of 6 and of 41 people, 150 Sedna users: ${JSON.stringify(counts)}`);
  assert.deepEqual(counts[40], counts[5], "the same requests whatever the home's size");
  assert.equal(counts[40].people, 2, "People reads Sedna's 150 users in two pages");
});

test("an account that never chose a pace is Normal: its turns are spaced by four tenths of Sedna's own limit", async (context) => {
  // The pacer's now stands still while the test runs: a turn `ahead` ms off stays that far off however slow the
  // machine, rather than falling due while the request is on its way.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { knex, connections, account, pat, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));
  const turns = () => knex("plugin_account_turns").where({ account_id: account.id });
  /** How far one request moves the account's next turn on, from a turn `ahead` ms off: no wait. */
  async function spacing(ahead) {
    const at = Date.now() + ahead;
    await turns().update({ next_at: new Date(at).toISOString() });
    const access = await connections.accessToken(account.id, as(pat));
    const answer = await access.fetch(`${access.api}/company/me`, { headers: { authorization: `Bearer ${access.accessToken}` } });
    assert.equal(answer.status, 200);
    return new Date((await turns().first()).next_at).getTime() - at;
  }
  assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).pace, null);
  // Sedna allows 100 requests a second; Normal uses 40, half of them spread evenly: a turn every 50 ms.
  assert.equal(await spacing(500), 50);
  // Fast uses 90, 45 of them spread: a turn every 22.2 ms, kept as 23 (rounded up to a whole millisecond).
  await knex("plugin_accounts").where({ id: account.id }).update({ pace: "fast" });
  assert.equal(await spacing(500), 23);
});
