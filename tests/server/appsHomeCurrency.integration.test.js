import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createServer } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The home's currency for its apps' money, through the app's real routes on the disposable test database: a home starts
// in its owner's preferred currency as it's made; its owners and admins change it (PUT /api/w/<home>/apps-currency),
// a member and someone outside the home are refused, and so is a code that isn't a currency, each leaving it as it was;
// the apps' theme says it (an opened app's and a view's reads: appsDataCurrency.test.js).
for (const name of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "TEST_DB_NAME"]) {
  assert.ok(process.env[name]?.trim(), `${name} must explicitly identify a disposable test database.`);
}

const runtimeEnv = {
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "apps-home-currency-test-only-secret",
  // Registering signs in at once here; the app itself confirms new accounts' email (JSKIT local auth).
  AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
};
const JSON_API = "application/vnd.api+json";
const PASSWORD = "Apps-currency-test-password-2026!";

/** Someone registered and signed in: their session and email. */
async function person(app, label) {
  const request = browser(app);
  const email = `${label}-${randomUUID()}@example.test`;
  assert.equal((await request("GET", "/api/session")).status, 200);
  const registered = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  return { request, email };
}

const preferCurrency = (who, currencyCode) => who.request("PATCH", "/api/settings/preferences", {
  json: { data: { type: "user-preferences", attributes: { currencyCode } } },
  headers: { "content-type": JSON_API, accept: JSON_API }
});
const makeHome = (who, name) => who.request("POST", "/api/workspaces", {
  json: { data: { type: "workspaces", attributes: { name } } },
  headers: { "content-type": JSON_API }
});

test("a home starts in its owner's currency, which its owners and admins change and nobody else can", async (context) => {
  const app = await createServer({ runtimeEnv });
  const knex = await connectTestDatabase();
  const made = [];
  context.after(async () => {
    await knex("workspaces").whereIn("id", made).del();
    await knex.destroy();
    await app.close();
  });
  const idOf = async (who) => String((await knex("users").where({ email: who.email }).first()).id);
  const [eva, ada, ben, sam] = [await person(app, "eva"), await person(app, "ada"), await person(app, "ben"), await person(app, "sam")];

  // Eva prefers euros, then makes a home, as New home does; Ada joins it as an admin and Ben as a member.
  assert.equal((await preferCurrency(eva, "EUR")).status, 200);
  const created = await makeHome(eva, "Bottega");
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const slug = created.body.data.attributes.slug;
  made.push(String(created.body.data.id));
  await knex("workspace_memberships").insert([
    { workspace_id: made[0], user_id: await idOf(ada), role_sid: "admin", status: "active" },
    { workspace_id: made[0], user_id: await idOf(ben), role_sid: "member", status: "active" }
  ]);
  const currencySeenBy = async (who) => (await who.request("GET", `/api/w/${slug}/apps-theme`)).body.currency;
  const route = `/api/w/${slug}/apps-currency`;
  const choose = async (who, currency) => {
    const answer = await who.request("PUT", route, { json: { currency } });
    return [answer.status, answer.body.code ?? answer.body.currency];
  };

  await context.test("the home starts in its owner's preferred currency, which everyone in it sees", async () => {
    assert.deepEqual([await currencySeenBy(eva), await currencySeenBy(ben)], ["EUR", "EUR"]);
  });

  await context.test("an admin changes it; a member, someone outside the home and a code that isn't a currency are refused", async () => {
    assert.deepEqual(await choose(ben, "GBP"), [403, "apps_currency_forbidden"]);
    // Someone outside the home is answered as for a home that isn't there.
    assert.equal((await sam.request("PUT", route, { json: { currency: "GBP" } })).status, 404);
    assert.deepEqual(await choose(eva, "EURO"), [400, "apps_currency_invalid"]);
    assert.deepEqual(await choose(eva, "XYZ"), [400, "apps_currency_invalid"]);
    assert.equal(await currencySeenBy(eva), "EUR", "each refusal left it as it was");
    // The owner chooses one by its code in any case; then an admin chooses another.
    assert.deepEqual(await choose(eva, "chf"), [200, "CHF"]);
    assert.equal(await currencySeenBy(ben), "CHF");
    assert.deepEqual(await choose(ada, "AUD"), [200, "AUD"]);
    assert.deepEqual([await currencySeenBy(ben), await currencySeenBy(ada)], ["AUD", "AUD"]);
  });

  await context.test("changing the owner's own currency later leaves the home's as it is", async () => {
    assert.equal((await preferCurrency(eva, "JPY")).status, 200);
    assert.equal(await currencySeenBy(eva), "AUD");
  });

  await context.test("a home made by someone who never chose a currency starts in JSKIT's default for them", async () => {
    const home = await makeHome(sam, "Sam's");
    assert.equal(home.status, 200, JSON.stringify(home.body));
    made.push(String(home.body.data.id));
    const theme = await sam.request("GET", `/api/w/${home.body.data.attributes.slug}/apps-theme`);
    assert.equal(theme.body.currency, "USD");
  });
});
