import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { COUNTRY_OWNS } from "../../packages/account/src/server/CountryFeature.js";
import { createPersonCountries } from "../../packages/account/src/server/personCountries.js";
import { createServerWith } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { browser } from "../support/browser.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { checkCopyEnv } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Each person's own country (personCountries.js, CountryFeature.js): unset until they say, set and changed by them
// alone, one of the world's countries. Its routes on a real server, the signed-in person's own (no one else's id is
// ever taken); the service under them, which runs a copy's handlers (`mercbot.country-chosen`) in the save's own
// transaction, telling them whether it is the person's first country, and tells the app after the commit; and what
// person_countries itself refuses.

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "person-country-test-only-secret",
  AI_PREMIUM_PROVIDER: "together",
  AI_PREMIUM_API_KEY: "",
  AI_ECONOMY_PROVIDER: "deepinfra",
  AI_ECONOMY_API_KEY: "",
  AI_IMAGES_PROVIDER: "",
  AI_IMAGES_API_KEY: "",
  NODE_ENV: "test",
  APP_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0"
});
const COUNTRY = "/api/account/country";
const PASSWORD = "a-long-test-password-1";

let app;
let standIn;
let dataDir;
let knex;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-person-country-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  app = await createServerWith({ runtimeEnv });
  knex = await connectTestDatabase();
});

after(async () => {
  await knex?.destroy();
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/** A new person, signed up and signed in (no home: a country is the person's own), and their id. */
async function person() {
  const email = `person-country-${randomUUID()}@example.test`;
  const request = browser(app);
  await request("GET", "/api/session");
  const signedUp = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(signedUp.status < 300, true, JSON.stringify(signedUp.body));
  const { id } = await knex("users").where({ email }).first();
  return { request, userId: String(id) };
}

/** A route's status and body. */
const answer = async (who, method, url, json) => {
  const { status, body } = await who.request(method, url, json ? { json } : {});
  return { status, body };
};

test("a new person has no country until they say", async () => {
  const who = await person();
  assert.deepEqual(await answer(who, "GET", COUNTRY), { status: 200, body: { country: null } });
});

test("a person sets their country, reads it back, and changes it", async () => {
  const who = await person();
  assert.deepEqual(await answer(who, "PUT", COUNTRY, { country: "IT" }), { status: 200, body: { country: "IT" } });
  assert.deepEqual(await answer(who, "GET", COUNTRY), { status: 200, body: { country: "IT" } });
  assert.deepEqual(await answer(who, "PUT", COUNTRY, { country: "AU" }), { status: 200, body: { country: "AU" } });
  assert.deepEqual(await answer(who, "GET", COUNTRY), { status: 200, body: { country: "AU" } });
  assert.deepEqual(await knex("person_countries").where({ user_id: who.userId }).pluck("country"), ["AU"]);
});

test("a person's country is theirs alone: another person's save changes only the other's, and no id is taken", async () => {
  const [one, other] = [await person(), await person()];
  await answer(one, "PUT", COUNTRY, { country: "NZ" });
  // An id in the body or the query is no one's: the route reads the signed-in person alone.
  assert.deepEqual(await answer(other, "PUT", `${COUNTRY}?userId=${one.userId}`, { country: "FR", userId: one.userId }),
    { status: 200, body: { country: "FR" } });
  assert.deepEqual(await answer(other, "GET", `${COUNTRY}?userId=${one.userId}`), { status: 200, body: { country: "FR" } });
  assert.deepEqual(await answer(one, "GET", COUNTRY), { status: 200, body: { country: "NZ" } });
  assert.deepEqual(await answer(other, "GET", COUNTRY), { status: 200, body: { country: "FR" } });
});

test("a code that isn't one of the world's countries is refused in words, and nothing is kept", async () => {
  const who = await person();
  for (const country of ["XX", "it", "ITA", "", null, 39]) {
    assert.deepEqual(await answer(who, "PUT", COUNTRY, { country }), {
      status: 400,
      body: { error: "Choose one of the world's countries.", code: "account.country.unknown", params: {} }
    }, JSON.stringify(country));
  }
  assert.deepEqual(await answer(who, "GET", COUNTRY), { status: 200, body: { country: null } });
});

test("signed out, both of the country's routes are refused as JSKIT refuses a signed-out request", async () => {
  const anonymous = browser(app);
  await anonymous("GET", "/api/session");
  // JSKIT's own refusal of a signed-out request, the same for any signed-in route.
  const { status, body } = await anonymous("GET", "/api/push");
  assert.equal(status, 401);
  for (const [method, json] of [["GET", undefined], ["PUT", { country: "IT" }]]) {
    const refused = await anonymous(method, COUNTRY, json ? { json } : {});
    assert.deepEqual({ status: refused.status, body: refused.body }, { status, body }, method);
  }
});

test("the service: a copy's handlers run in the save's transaction, told the first country, and the app is told after", async (context) => {
  const stamp = randomBytes(5).toString("hex");
  const people = [];
  context.after(() => knex("users").whereIn("id", people).del());
  async function someone(name) {
    const [row] = await knex("users").insert({
      auth_provider: "test", auth_provider_user_sid: `person-country-${name}-${stamp}`,
      email: `person-country-${name}-${stamp}@example.test`, username: `pc${name}${stamp}`, display_name: name
    }).returning("id");
    people.push(String(row.id));
    return String(row.id);
  }
  const { features } = await ownedHandles(knex, context, { "mercbot.account.country": COUNTRY_OWNS });
  const { resources, systemContext } = features["mercbot.account.country"];
  const published = [];
  const events = { publish: async (event) => published.push(event) };
  const asPerson = (userId) => requestContextOptions({ user: { id: userId } });

  await context.test("each handler is given the person, the country, whether it is their first, and the save's transaction", async () => {
    const heard = [];
    const handler = async (userId, country, { first }, options) => {
      // Inside the save's transaction, the row it is saving is already there.
      const seen = await knex("person_countries").transacting(options.trx).where({ user_id: userId }).first();
      heard.push({ userId, country, first, inTransaction: Boolean(options.trx), seen: seen?.country });
    };
    const countries = createPersonCountries({ personCountries: resources.personCountries, chosen: [handler], events, systemContext });
    const userId = await someone("first");
    published.length = 0;
    assert.deepEqual(await countries.saveCountry("IT", asPerson(userId)), { country: "IT" });
    assert.deepEqual(await countries.saveCountry("AU", asPerson(userId)), { country: "AU" });
    assert.deepEqual(heard, [
      { userId, country: "IT", first: true, inTransaction: true, seen: "IT" },
      { userId, country: "AU", first: false, inTransaction: true, seen: "AU" }
    ]);
    const told = { type: "entity.changed", source: "account", entity: "country", entityId: userId };
    assert.deepEqual(published, [told, told]);
  });

  await context.test("of two first saves at once, one alone is the first, and the person keeps one country", async () => {
    const heard = [];
    const handler = async (_userId, country, { first }) => {
      heard.push({ country, first });
    };
    const countries = createPersonCountries({ personCountries: resources.personCountries, chosen: [handler], events, systemContext });
    const userId = await someone("together");
    await Promise.all([countries.saveCountry("IT", asPerson(userId)), countries.saveCountry("FR", asPerson(userId))]);
    assert.deepEqual(heard.map(({ first }) => first).sort(), [false, true]);
    const kept = await knex("person_countries").where({ user_id: userId }).pluck("country");
    assert.deepEqual(kept, [heard.find(({ first }) => !first).country], "the later save's country, in one row");
  });

  await context.test("a handler that fails undoes the save, and nothing is told", async () => {
    const failing = async () => {
      throw new Error("the copy's handler failed");
    };
    const countries = createPersonCountries({ personCountries: resources.personCountries, chosen: [failing], events, systemContext });
    const userId = await someone("undone");
    published.length = 0;
    await assert.rejects(countries.saveCountry("IT", asPerson(userId)), /the copy's handler failed/u);
    assert.deepEqual(await countries.country(asPerson(userId)), { country: null });
    assert.deepEqual(published, []);
  });

  await context.test("the server reads one person's country by their id, as a bot's turn does; none is null", async () => {
    const countries = createPersonCountries({ personCountries: resources.personCountries, chosen: [], events, systemContext });
    const [userId, none] = [await someone("read"), await someone("none")];
    await countries.saveCountry("GB", asPerson(userId));
    assert.equal(await countries.countryOf(userId), "GB");
    assert.equal(await countries.countryOf(none), null);
  });

  await context.test("person_countries keeps one two-letter capital code per person, and goes with them", async () => {
    const userId = await someone("table");
    await assert.rejects(knex("person_countries").insert({ user_id: userId, country: "it" }), { constraint: "person_countries_country_check" });
    await knex("person_countries").insert({ user_id: userId, country: "IT" });
    await assert.rejects(knex("person_countries").insert({ user_id: userId, country: "AU" }), { constraint: "ux_person_countries_key" });
    await knex("users").where({ id: userId }).del();
    assert.deepEqual(await knex("person_countries").where({ user_id: userId }).pluck("country"), []);
  });
});
