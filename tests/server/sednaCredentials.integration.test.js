import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { z } from "zod";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { lockWaiters } from "../support/lockWaits.mjs";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { rowsFrom } from "../support/queryCount.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { startFakeSedna } from "../support/fakeSedna.mjs";
import { buildSednaTools } from "../../packages/bots/src/server/sednaTools.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { connectionsWith, sealedValuesFor } from "../support/sealedValues.mjs";
import { createFeedPositions } from "../../packages/integrations/src/server/feedPositions.js";
import { INTEGRATIONS_OWNS, homeDirectory } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { createSednaCredentials } from "../../packages/integrations/src/server/sednaCredentials.js";

// Sedna connected with a home's API credentials (D-93), against the disposable test database and the stand-in Sedna
// (fakeSedna.mjs): credentials checked before they're saved and sealed, the hourly key made again under the account's
// row lock, who each person is in Sedna (by email, or picked and confirmed by an owner or admin, never someone else),
// and a bot reading only its person's teams.
const VAULT = randomBytes(32).toString("base64");
// One connection and the integrations' handles for the file, stopped after every test's own cleanup has run: each test
// has its own stand-in Sedna, people, home and account.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { profiles, memberships, features } = await ownedHandles(knex, fileCleanup, { "mercbot.integrations": INTEGRATIONS_OWNS });
const { resources, systemContext } = features["mercbot.integrations"];
const MANAGE = ["workspace.settings.update"];
// What a bot hears of a Sedna message outside its person's teams (sednaApi.js), of a person's first ask for recent mail
// (sednaTools.js), and for a person Sedna knows by no address (sednaActions.js).
const NOT_IN_TEAMS = "That message isn't in any of the person's Sedna teams, so it can't be read here, and nothing of it was shown. Say so plainly; don't guess what it says.";
const FIRST_ASK = "This is the first time this person asks, so watching Sedna's new mail starts now: only mail from about now on shows here, " +
  "and asking again later gives what came in meanwhile. Say so plainly. For older mail, use by_tag or by_job.";
const NOT_MATCHED = "The person isn't matched to a Sedna user: no Sedna user has their email address. They pick themselves in Connect accounts " +
  "(Sedna, Who you are in Sedna), and an owner or admin confirms it; until then their bot uses nothing in Sedna. Say so plainly in a line; " +
  "don't use Sedna another way.";

async function setup(context) {
  const sedna = await startFakeSedna();
  const stamp = newStamp();
  const kit = { knex, cleanup: context };
  // Pat owns the home and Lee is an admin, both Sedna users by email; Sam, Kim and Ari sign in with addresses Sedna
  // doesn't know, Ari as an admin.
  const [pat, lee, sam, kim, ari] = await newPeople(kit, [
    { name: "Pat", email: "pat@acme.example" },
    { name: "Lee", email: "lee@acme.example" },
    ...["Sam", "Kim", "Ari"].map((name) => ({ name, email: `${name.toLowerCase()}-${stamp}@home.example` }))
  ], { stamp });
  const { homeId } = await newHome(kit, pat, { members: [[lee, "admin"], sam, kim, [ari, "admin"]], name: "Shipping", slug: "sedna", stamp });
  // Fast, so these tests don't wait their turns (requestPace.integration.test.js tests the paces themselves, D-96).
  const [account] = await knex("plugin_accounts").insert({ user_id: pat, workspace_id: homeId, plugin_id: "sedna", name: "", pace: "fast" }).returning("*");
  context.after(() => sedna.close());

  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const catalogue = (await loadCatalogue()).filter((entry) => entry.id === "sedna");
  // As the feature makes them: with each person's place in Sedna's feed (D-225).
  const connections = {
    ...connectionsWith({
      resources,
      accounts,
      // No home's calendars or address books here to forget when an account goes (D-315).
      forgetSynced: async () => {},
      systemContext,
      catalogue,
      env: { APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT },
      providers: {},
      isMember: async () => true,
      recordActivity: async () => {},
      credentialKinds: { sedna: createSednaCredentials({ standIn: sedna.url }) },
      ...homeDirectory({ memberships, profiles })
    }),
    ...createFeedPositions({ accounts, feeds: resources.pluginAccountFeeds })
  };
  const integrations = createIntegrationsService({ resources, accounts, catalogue, connections, profiles, systemContext });
  const as = (id, manage = false) => requestContextOptions({ user: { id }, workspace: { id: homeId }, permissions: manage ? MANAGE : [] });
  const good = { tenant: "https://acme.sednanetwork.com/", clientId: sedna.clientId, clientSecret: sedna.clientSecret };
  // The service on other accounts (a test that holds their reads).
  const serviceWith = (changed) => createIntegrationsService({ resources, accounts: changed, catalogue, connections, profiles, systemContext });
  // A bot's Sedna tools on its person's turn, its connected accounts the home's connected Sedna ones; outside words
  // marked as such (`untrustedMail`).
  const reach = { reachableAccounts: async (call) => (await accounts.reachable(call)).filter((entry) => entry.pluginId === "sedna" && entry.status === "connected"), connections };
  const botOf = (userId, untrustedMail = (text) => `<<${text}>>`) => buildSednaTools({
    appFor: () => ({ integrations: reach, reach: { userId, personal: true }, call: as(userId) }),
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
    untrustedMail
  });
  return { knex, sedna, connections, accounts, integrations, serviceWith, botOf, account, homeId, people: { pat, lee, sam, kim, ari }, as, good };
}

/** The account's row as kept. */
const rowOf = (account) => knex("plugin_accounts").where({ id: account.id }).first();

test("only an owner or admin saves a home's Sedna credentials", async (context) => {
  const { connections, account, people: { sam }, as, good } = await setup(context);
  await assert.rejects(connections.saveCredentials(account.id, good, as(sam)), { statusCode: 403, code: "integrations_account_manage_forbidden" });
});

test("credentials Sedna refuses aren't saved, and say where to check them", async (context) => {
  const { connections, account, people: { pat }, as, good } = await setup(context);
  await assert.rejects(connections.saveCredentials(account.id, { ...good, clientSecret: "wrong" }, as(pat, true)), {
    statusCode: 400,
    code: "integrations_credentials_refused",
    message: "Sedna didn't accept that client ID and secret for acme.sednanetwork.com. Check them in Sedna's API credential management."
  });
  const row = await rowOf(account);
  assert.deepEqual([row.status, row.tokens], ["needs-auth", null]);
});

test("a tenant typed as another host is refused, and never leaves acme's label", async (context) => {
  const { sedna, connections, account, people: { pat }, as, good } = await setup(context);
  await assert.rejects(connections.saveCredentials(account.id, { ...good, tenant: "acme.example.com" }, as(pat, true)), { code: "integrations_sedna_tenant_invalid" });
  assert.equal(sedna.requests.filter((entry) => entry.tenant !== "acme").length, 0);
});

test("a tenant Sedna doesn't know is refused", async (context) => {
  const { connections, account, people: { pat }, as, good } = await setup(context);
  await assert.rejects(connections.saveCredentials(account.id, { ...good, tenant: "other" }, as(pat, true)), { code: "integrations_sedna_tenant_unknown" });
});

test("credentials with a field left blank name it", async (context) => {
  const { connections, account, people: { pat }, as, good } = await setup(context);
  await assert.rejects(connections.saveCredentials(account.id, { ...good, clientId: " " }, as(pat, true)), { code: "integrations_credentials_field_missing", message: "Fill in Client ID." });
});

test("credentials Sedna takes are saved under the company's name, once Sedna names it and the people it has", async (context) => {
  const { sedna, connections, account, people: { pat }, as, good } = await setup(context);
  const saved = await connections.saveCredentials(account.id, good, as(pat, true));
  const stored = await rowOf(account);
  assert.deepEqual([saved.label, stored.status, stored.label], ["Acme Shipping", "connected", "Acme Shipping"]);
  assert.deepEqual(sedna.requests.map((entry) => entry.route), ["/oauth/token", "/2019-01-01/company/me", "/2019-01-01/user"]);
});

test("saved credentials match the home's people to Sedna's users by email", async (context) => {
  const { connections, account, people: { pat, lee, sam, kim, ari }, as, good } = await setup(context);
  const saved = await connections.saveCredentials(account.id, good, as(pat, true));
  assert.deepEqual(saved.matched.map((entry) => [entry.id, entry.sednaName]).sort(), [[lee, "Lee Roe"], [pat, "Pat Doe"]].sort());
  assert.deepEqual(saved.unmatched.map((entry) => entry.id).sort(), [sam, kim, ari].sort());
});

test("saved credentials are sealed", async (context) => {
  const { sedna, connections, account, people: { pat }, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));
  const stored = await rowOf(account);
  assert.doesNotMatch(JSON.stringify(stored.tokens), /acme-secret|acme-client/u);
  const opened = await sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT }).open(stored.tokens, "plugin_accounts:tokens", String(stored.id));
  assert.deepEqual(opened.values, { tenant: "acme", clientId: sedna.clientId, clientSecret: sedna.clientSecret });
});

test("a home's Sedna account is connected only by its credentials: never signed in to, bridged or lent by the hub", async (context) => {
  const { connections, account, people: { pat }, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));
  const stored = await rowOf(account);
  await assert.rejects(connections.connect(account.id, as(pat, true)), { statusCode: 409, code: "integrations_credentials_only" });
  await assert.rejects(connections.startBridgedSignIn("sedna", { connectionFor: async () => "1", lentTo: "1" }, as(pat)), { statusCode: 409, code: "integrations_credentials_only" });
  await assert.rejects(connections.bridgedToken("1", "sedna", stored.tokens, async () => {}, as(pat)), { code: "integrations_credentials_only" });
});

test("the hourly key is made again under the account's row lock, once for two calls at the same moment", async (context) => {
  const { knex, sedna, connections, account, people: { pat, sam }, as, good } = await setup(context);
  sedna.state.expiresIn = 30; // under a minute: not fresh, so the next call makes a new key
  await connections.saveCredentials(account.id, good, as(pat, true));
  sedna.state.expiresIn = 3600;
  const before = sedna.state.tokens;
  // Sedna's answer is held until the other call waits for the account's row lock (or, without the lock, asks Sedna too).
  const held = sedna.holdTokens();
  const both = Promise.all([connections.accessToken(account.id, as(sam)), connections.accessToken(account.id, as(pat))]);
  for (const limit = performance.now() + 10000; !(held.waiting() === 2 || (held.waiting() === 1 && (await lockWaiters(knex)) === 1));) {
    if (performance.now() > limit) throw new Error(`The two calls didn't overlap: ${held.waiting()} key requests held`);
    await new Promise((resolve) => setImmediate(resolve));
  }
  held.release();
  const [one, two] = await both;
  assert.equal(sedna.state.tokens - before, 1, "one key for both calls");
  assert.equal(one.accessToken, two.accessToken);
  assert.deepEqual([one.renewed || two.renewed, one.api], [true, `${sedna.url}/acme/platform/2019-01-01`]);
  const again = await connections.accessToken(account.id, as(sam));
  assert.deepEqual([again.accessToken, again.renewed, sedna.state.tokens - before], [one.accessToken, false, 1], "a fresh key is used as it is");
});

test("credentials Sedna drops sign the account out, for an owner or admin to enter again", async (context) => {
  const { knex, sedna, connections, account, people: { pat, sam }, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));
  const { accessToken: refused } = await connections.accessToken(account.id, as(sam));
  // Sedna refusing the key, and then the credentials themselves: the account is signed out, for an admin to fix.
  sedna.state.revoked = true;
  await assert.rejects(connections.accessToken(account.id, as(sam), { refused }), {
    statusCode: 409,
    code: "integrations_credentials_missing",
    message: "Sedna isn't connected: an owner or admin of the home enters its API credentials in Connect accounts."
  });
  const signedOut = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([signedOut.status, signedOut.tokens], ["needs-auth", null]);
});

test("Sedna's bin: only the home's owners and admins remove it, and its people's matches go with it", async (context) => {
  const { knex, connections, integrations, account, homeId, people: { pat, sam }, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));
  // Its bin (D-110): only the home's owners and admins remove it, and its people matches go with it.
  await knex("plugin_account_people").insert({
    workspace_id: homeId, account_id: account.id, user_id: sam, org: "acme", app_user_id: "203", app_user_name: "Sam Poe", status: "asked"
  });
  await assert.rejects(integrations.removeAccount(account.id, as(sam)), { statusCode: 403 });
  assert.equal(Number((await knex("plugin_account_people").where({ account_id: account.id }).count({ n: "*" }))[0].n), 1);
  await integrations.removeAccount(account.id, as(pat, true));
  assert.equal(await knex("plugin_accounts").where({ id: account.id }).first(), undefined);
  assert.equal(Number((await knex("plugin_account_people").where({ account_id: account.id }).count({ n: "*" }))[0].n), 0);
  await assert.rejects(connections.accessToken(account.id, as(sam)), { statusCode: 404 });
});

// Sedna matches the home's first fifty people (sednaCredentials.js PEOPLE_CHECKED): saving credentials and the people
// list read those fifty and how many there are, never every member of the home; someone past them whose pick waits is
// listed to be confirmed, and the rest are counted.
test("saving credentials and the people list read the home's first fifty people and their count, for a home of 5 as of 65", async (context) => {
  const { knex, connections, account, homeId, people: { pat, lee, sam, kim, ari }, as, good } = await setup(context);
  /** What `work` answers, with the rows its reads of memberships and of users brought back. */
  const reading = async (work) => {
    let answer = null;
    let users = 0;
    const memberships = await rowsFrom(knex, "workspace_memberships", async () => {
      users = await rowsFrom(knex, "users", async () => {
        answer = await work();
      });
    });
    return { answer, memberships, users };
  };
  const small = await reading(() => connections.saveCredentials(account.id, good, as(pat, true)));
  const smallList = await reading(() => connections.appPeople(account.id, as(pat, true)));
  assert.deepEqual([small.answer.matched.length + small.answer.unmatched.length, small.answer.more, small.memberships, small.users], [5, 0, 5, 5]);
  assert.deepEqual([smallList.answer.people.map((entry) => entry.id), smallList.answer.more, smallList.memberships, smallList.users], [[pat, lee, sam, kim, ari], 0, 5, 5]);

  const stamp = newStamp();
  // Removed by the test itself, below.
  const added = await newPeople({ knex }, Array.from({ length: 60 }, (_, index) => ({ name: `Crowd ${index}`, email: `crowd-${stamp}-${index}@home.example` })), { stamp });
  await knex("workspace_memberships").insert(added.map((userId) => ({ workspace_id: homeId, user_id: userId, role_sid: "member", status: "active" })));
  // Gone before the setup's own cleanup removes the home: the home's memberships and picks go with them.
  try {
    // The home's last person, past the first fifty, picked Sam's Sedna user and waits for an owner or admin.
    const last = added.at(-1);
    await knex("plugin_account_people").insert({ workspace_id: homeId, account_id: account.id, user_id: last, org: "acme", app_user_id: "203", app_user_name: "Sam Poe", status: "asked" });

    const large = await reading(() => connections.saveCredentials(account.id, good, as(pat, true)));
    // Fifty memberships and their count, and fifty people's profiles.
    assert.deepEqual([large.answer.matched.length + large.answer.unmatched.length, large.answer.more, large.memberships, large.users], [50, 15, 51, 50]);
    const largeList = await reading(() => connections.appPeople(account.id, as(pat, true)));
    const listed = largeList.answer.people;
    assert.deepEqual(listed.map((entry) => entry.id), [pat, lee, sam, kim, ari, ...added.slice(0, 45), last], "the first fifty, then whoever past them picked");
    assert.deepEqual(listed.at(-1), { id: last, name: "Crowd 59", email: `crowd-${stamp}-59@home.example`, asked: { id: "203", name: "Sam Poe" } });
    assert.deepEqual([largeList.answer.more, largeList.memberships, largeList.users], [14, 52, 51], "the other fourteen are counted, not read");
  } finally {
    await knex("plugin_account_people").whereIn("user_id", added).del();
    await knex("workspace_memberships").whereIn("user_id", added).del();
    await knex("users").whereIn("id", added).del();
  }
});

test("who each person is in Sedna: their address, or the user they pick once an owner or admin confirms it; never someone else", async (context) => {
  const { knex, connections, account, people: { pat, lee, sam, kim, ari }, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));

  const patInSedna = await connections.appPerson(account.id, as(pat));
  assert.deepEqual([patInSedna.person.id, patInSedna.via, patInSedna.person.teams], ["201", "email", [{ id: "11", name: "Chartering" }]]);
  assert.deepEqual(await connections.appPerson(account.id, as(sam)), { app: "Sedna", person: null, asked: null });
  assert.deepEqual((await connections.appUsers(account.id, "sam", as(sam))).map((user) => user.id), ["203"], "Sedna's users found by a search");

  // Nobody picks someone else: a user another person of the home has by address, an archived one, or a made-up id.
  await assert.rejects(connections.pickAppUser(account.id, "201", as(sam)), { statusCode: 409, code: "integrations_app_user_taken" });
  await assert.rejects(connections.pickAppUser(account.id, "204", as(sam)), { statusCode: 404, code: "integrations_app_user_unknown" });
  await assert.rejects(connections.pickAppUser(account.id, "../company/me", as(sam)), { code: "integrations_app_user_unknown" });
  // Someone Sedna knows by address picks no one else.
  await assert.rejects(connections.pickAppUser(account.id, "203", as(pat, true)), { code: "integrations_app_person_matched" });

  // A member's pick waits for an owner or admin; until then they're no one in Sedna.
  const asked = await connections.pickAppUser(account.id, "203", as(sam));
  assert.deepEqual([asked.person, asked.asked], [null, { id: "203", name: "Sam Poe" }]);
  const onlyManagers = {
    statusCode: 403,
    code: "integrations_app_people_forbidden",
    message: "Only the home's owners and admins can say who its people are at this app."
  };
  await assert.rejects(connections.confirmAppPerson(account.id, sam, as(kim)), onlyManagers);
  await assert.rejects(connections.appPeople(account.id, as(kim)), onlyManagers);
  const listed = await connections.appPeople(account.id, as(lee, true));
  const shown = Object.fromEntries(listed.people.map((entry) => [entry.id, entry]));
  assert.deepEqual([shown[pat].via, shown[pat].appUser.name, shown[sam].asked.name, shown[kim].asked, shown[lee].via], ["email", "Pat Doe", "Sam Poe", null, "email"]);

  const confirmed = await connections.confirmAppPerson(account.id, sam, as(lee, true));
  assert.equal(confirmed.people.find((entry) => entry.id === sam).via, "picked");
  const samInSedna = await connections.appPerson(account.id, as(sam));
  assert.deepEqual([samInSedna.person.id, samInSedna.via, samInSedna.person.teams.map((team) => team.name)], ["203", "picked", ["Chartering", "Operations"]]);
  await assert.rejects(connections.confirmAppPerson(account.id, sam, as(lee, true)), { statusCode: 404, code: "integrations_app_person_not_asked" });
  await assert.rejects(connections.confirmAppPerson(account.id, sam, as(lee, true)), {
    message: "There's nothing to confirm for that person any more: their pick was already confirmed or withdrawn."
  }, "an owner or admin whose list is behind reads what happened");
  // One Sedna user is one person: Kim can't be Sam too.
  await assert.rejects(connections.pickAppUser(account.id, "203", as(kim)), { code: "integrations_app_user_taken" });

  // An admin's own pick is confirmed at once; a member can't undo someone else's.
  const ariInSedna = await connections.pickAppUser(account.id, "205", as(ari, true));
  assert.deepEqual([ariInSedna.person.id, ariInSedna.via], ["205", "picked"]);
  await assert.rejects(connections.forgetAppPerson(account.id, ari, as(kim)), { statusCode: 403 });
  await connections.forgetAppPerson(account.id, "me", as(sam));
  assert.equal((await connections.appPerson(account.id, as(sam))).person, null);
  assert.deepEqual(
    (await knex("plugin_account_people").where({ account_id: account.id }).select("user_id", "app_user_id", "status", "org")).map((entry) => [String(entry.user_id), entry.app_user_id, entry.status, entry.org]),
    [[ari, "205", "confirmed", "acme"]]
  );
});

test("a bot reads only its person's Sedna teams, through the whole chain", async (context) => {
  const { sedna, connections, botOf, account, people: { pat, lee, kim }, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));

  const patBot = botOf(pat);
  // Pat's first ask starts watching from the newest event (D-225); mail coming in after it is Pat's next recent mail,
  // their teams' only, kept in the home's database between asks.
  const watching = await patBot.sednaMessages.execute({ action: "recent" });
  assert.equal(watching.result.note, FIRST_ASK);
  const urgent = sedna.receive({ team: "11", subject: "Urgent: new instructions" });
  sedna.receive({ team: "12", subject: "Bunkers for Operations" });
  const recent = await patBot.sednaMessages.execute({ action: "recent" });
  assert.deepEqual(recent.result.messages.map((entry) => entry.id), [urgent], "Operations' message isn't Pat's");
  assert.equal(recent.result.messages[0].subject, "<<Urgent: new instructions>>", "outside words, marked as such");
  const other = await patBot.sednaMessages.execute({ action: "read", id: "1002" });
  assert.equal(other.error, NOT_IN_TEAMS);
  assert.doesNotMatch(JSON.stringify(other), /Bunkers/u);
  const tagged = await patBot.sednaMessages.execute({ action: "by_tag", tag: "Fixtures" });
  assert.deepEqual(tagged.result.messages.map((entry) => entry.id), ["1001"]);
  assert.equal(sedna.requests.find((entry) => entry.route.endsWith("/messageV2")).query["filter[team]"], "11");
  assert.equal((await patBot.sednaMessages.execute({ action: "read", id: "1001" })).result.text, "<<Recap attached. Laycan 3-5 Dec.>>");

  // Lee is in Operations only; Kim is no one in Sedna.
  assert.equal((await botOf(lee).sednaMessages.execute({ action: "read", id: "1001" })).error, NOT_IN_TEAMS);
  assert.equal((await botOf(kim).sednaMessages.execute({ action: "recent" })).error, NOT_MATCHED);
});

// Each person's place in Sedna's feed is their own (D-225, one row a person and account): Lee asking for the first time
// starts Lee's own place, never carrying on from Pat's, and each one's next ask hands what came in since their own.
test("each person reads recent mail on from their own place in the feed, never another person's", async (context) => {
  const { sedna, connections, botOf, account, people: { pat, lee }, as, good } = await setup(context);
  await connections.saveCredentials(account.id, good, as(pat, true));
  const patBot = botOf(pat);
  const leeBot = botOf(lee);
  assert.equal((await patBot.sednaMessages.execute({ action: "recent" })).result.note, FIRST_ASK);
  const forPat = sedna.receive({ team: "11", subject: "Laycan moved" });
  assert.equal((await leeBot.sednaMessages.execute({ action: "recent" })).result.note, FIRST_ASK, "Lee's first ask starts Lee's own place");
  const forLee = sedna.receive({ team: "12", subject: "Bunkers for Operations" });
  const patNext = await patBot.sednaMessages.execute({ action: "recent" });
  const leeNext = await leeBot.sednaMessages.execute({ action: "recent" });
  assert.deepEqual([patNext.result.messages.map((entry) => entry.id), leeNext.result.messages.map((entry) => entry.id)], [[forPat], [forLee]]);
});

test("credentials without COMPANY_READ are named as missing it, by a key and as Basic auth alike", async (context) => {
  const { sedna, connections, account, people: { pat }, as, good } = await setup(context);
  // Without COMPANY_READ, Sedna takes the credential but won't name the company: Connect names the permission, by a key
  // and as Basic auth alike, rather than calling the credential wrong.
  sedna.state.forbidden = ["/company/me"];
  const noCompany = {
    statusCode: 400,
    code: "integrations_sedna_permission_missing",
    message: "These API credentials may not read company in Sedna: give them COMPANY_READ (Connect accounts lists every permission bots use)."
  };
  await assert.rejects(connections.saveCredentials(account.id, good, as(pat, true)), noCompany);
  // Sedna's token endpoint turns this credential down, as for one an organisation uses only as Basic auth elsewhere.
  sedna.state.basicOnly = true;
  const basicFrom = sedna.requests.length;
  await assert.rejects(connections.saveCredentials(account.id, good, as(pat, true)), noCompany);
  // Tried as Basic auth on /company/me, and taken there, it checks the company again.
  assert.deepEqual(
    sedna.requests.slice(basicFrom).filter((entry) => entry.route.startsWith("/2019-01-01/")).map((entry) => [entry.route, entry.scheme]),
    [["/2019-01-01/company/me", "Basic"], ["/2019-01-01/company/me", "Basic"]]
  );
});

test("credentials Sedna takes only as a username and password (Basic auth) connect the same way, and bots read with them", async (context) => {
  const { sedna, connections, botOf, account, people: { pat }, as, good } = await setup(context);
  // Sedna's token endpoint turns this credential down, as for one an organisation uses only as Basic auth elsewhere.
  sedna.state.basicOnly = true;
  const basicFrom = sedna.requests.length;
  await assert.rejects(connections.saveCredentials(account.id, { ...good, clientSecret: "wrong" }, as(pat, true)), { code: "integrations_credentials_refused" });
  const saved = await connections.saveCredentials(account.id, good, as(pat, true));
  assert.equal(saved.label, "Acme Shipping");
  const bot = botOf(pat, (text) => text);
  // The bot's first recent read starts at the newest event (D-225): its message.
  const recent = await bot.sednaMessages.execute({ action: "recent" });
  assert.deepEqual(recent.result.messages.map((entry) => entry.id), ["1003"]);
  const reads = sedna.requests.slice(basicFrom).filter((entry) => entry.route.startsWith("/2019-01-01/"));
  // Each save tries the credential as Basic auth on /company/me, and one taken there checks the company again: once for
  // the wrong one, twice for the good one; then the people it matches, Pat's teams and the bot's read.
  assert.deepEqual(reads.map((entry) => entry.route.replace("/2019-01-01", "")), [
    ...Array(3).fill("/company/me"), "/user", "/user", "/user/201/team", "/event/latest", "/message/1003"
  ]);
  assert.deepEqual([...new Set(reads.map((entry) => entry.scheme))], ["Basic"], "every call as Basic auth, none with a key");
});

/**
 * The service on accounts whose first two looks for the home's Sedna accounts each wait for the other before answering,
 * so both find what was there before either adds one (`looked`, how many each found).
 */
function racingLooks(accounts, serviceWith) {
  const looked = [];
  let both;
  const met = new Promise((resolve) => { both = resolve; });
  const racing = serviceWith({
    ...accounts,
    async reachable(options, query) {
      const found = await accounts.reachable(options, query);
      if (query?.filters?.pluginId === "sedna" && looked.length < 2) {
        looked.push(found.length);
        if (looked.length === 2) both();
        await met;
      }
      return found;
    }
  });
  return { looked, racing };
}

test("only the home's owners and admins add Sedna, whose unlabelled account is the home's one", async (context) => {
  const { knex, connections, integrations, account, homeId, people: { pat, lee, sam }, as, good } = await setup(context);
  await knex("plugin_accounts").where({ id: account.id }).del();
  await assert.rejects(integrations.install("sedna", as(sam)), { statusCode: 403, code: "integrations_home_app_forbidden" });
  const listed = await integrations.install("sedna", as(lee, true));
  const [home] = listed.plugins.find((entry) => entry.id === "sedna").accounts;
  assert.deepEqual([home.status, home.addedByYou], ["needs-auth", true]);
  await integrations.install("sedna", as(pat, true));
  assert.equal((await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "sedna" })).length, 1, "one home account, however many add it");
  await assert.rejects(integrations.addAccount("sedna", "", as(lee, true)), { statusCode: 400, code: "integrations_account_label_missing" });
  await assert.rejects(integrations.addAccount("sedna", "second", as(sam)), { statusCode: 403, code: "integrations_home_app_forbidden" });
  // A second, labelled one is the home's too; its adder removes it.
  const { accountId: second } = await integrations.addAccount("sedna", "Second desk", as(lee, true));
  await integrations.removeAccount(second, as(lee, true));
  assert.equal(await knex("plugin_accounts").where({ id: second }).first(), undefined, "its adder removed it");

  // A member sees the home's account and, once connected, gets the Sedna tools on their own turns.
  assert.deepEqual((await integrations.toolSwitches(as(sam))).connected, []);
  await connections.saveCredentials(home.id, good, as(lee, true));
  const seen = (await integrations.list(as(sam))).plugins.find((entry) => entry.id === "sedna");
  assert.deepEqual([seen.installed, seen.accounts.map((entry) => [entry.status, entry.label])], [true, [["connected", "Acme Shipping"]]]);
  assert.deepEqual((await integrations.toolSwitches(as(sam))).connected, ["sedna"]);
});

test("two owners adding Sedna at the same moment make one home account between them", async (context) => {
  const { knex, accounts, serviceWith, account, homeId, people: { pat, lee }, as } = await setup(context);
  await knex("plugin_accounts").where({ id: account.id }).del();
  // Sedna stays on the home's list without its account, as removing an app's last account leaves it (D-110). Were it
  // not on the list yet, the second would wait for the first's adding it there and then find its account.
  await knex("home_plugins").insert({ workspace_id: homeId, plugin_id: "sedna", user_id: pat }).onConflict(["workspace_id", "plugin_id"]).ignore();
  // Each looks for the home's account and finds none before either makes one: the race, every time.
  const { looked, racing } = racingLooks(accounts, serviceWith);
  await Promise.all([racing.install("sedna", as(pat, true)), racing.install("sedna", as(lee, true))]);
  assert.deepEqual(looked, [0, 0]);
  const made = await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "sedna" });
  assert.equal(made.length, 1, "the second found the first's");
  // The index keeps it so for any other writer; an account added for everyone with a label isn't held to it.
  await assert.rejects(knex("plugin_accounts").insert({ user_id: lee, workspace_id: homeId, plugin_id: "sedna", name: "" }), { code: "23505" });
  await knex("plugin_accounts").insert({ user_id: lee, workspace_id: homeId, plugin_id: "sedna", name: "Second desk" });
});

test("two owners adding Sedna's unlabelled account at the same moment: the second is asked for a label, never a database error", async (context) => {
  const { knex, accounts, serviceWith, account, homeId, people: { pat, lee }, as } = await setup(context);
  await knex("plugin_accounts").where({ id: account.id }).del();
  // Each looks for the home's unlabelled account and finds none before either adds one: the race, every time.
  const { looked, racing } = racingLooks(accounts, serviceWith);
  const settled = await Promise.allSettled([racing.addAccount("sedna", "", as(pat, true)), racing.addAccount("sedna", "", as(lee, true))]);
  assert.deepEqual(looked, [0, 0]);
  assert.deepEqual(
    settled.filter((outcome) => outcome.status === "rejected").map(({ reason }) => [reason.statusCode, reason.code, reason.message]),
    [[400, "integrations_account_label_missing", "Give the account a label, such as work or family."]]
  );
  assert.equal((await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "sedna", name: "" })).length, 1, "one unlabelled home account");
});
