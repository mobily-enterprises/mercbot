import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// A tryout (app_try, D-71) and a saved test (D-175) see an app's money as its people do, in the home's currency: the
// Builder reads "€12.50" where the screen shows it, and a test expecting it passes.

/** A price list's app: each item's price (a money field), and the delivery's (formatMoney in a formula). */
const PRICES = Object.freeze({
  home: "list",
  screens: {
    list: {
      data: { all: { from: "items", sort: "name" } },
      content: [
        { type: "list", rows: "=data.all", title: "=row.price", empty: "No items." },
        { type: "text", value: "=\"Delivery \" + formatMoney(500.0)" }
      ]
    }
  }
});

/** A home in euros with the prices app's draft and one item, Tea at 12.50 (1250 cents). */
async function pricesHome(context, slug) {
  const home = await appsHome(context, { slug });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { registry, apps, gate, homeZone } = home.apps;
  await homeZone.chooseCurrency(person, "EUR", home.options);
  await registry.createTable(person, { key: "items", fields: [{ key: "name", type: "text", required: true }, { key: "price", type: "money" }] }, home.options);
  await gate.create(ctx, "items", { name: "Tea", price: 1250 });
  await apps.createApp(person, { name: "Prices" }, home.options);
  assert.deepEqual((await apps.saveDraft(person, "prices", PRICES, "v1", home.options)).errors, []);
  return { home, person, ctx };
}

test("a tryout shows a money field in the home's currency", async (context) => {
  const { home, ctx } = await pricesHome(context, "try-currency");
  const tried = await home.apps.trial.tryScreen(ctx, { slug: "prices", screen: "list" });
  const [list, delivery] = tried.shown.parts;
  assert.deepEqual(list.items.map((item) => item.title), ["€12.50"], "the item's price");
  assert.deepEqual(delivery, { text: "Delivery €5.00" }, "the delivery's price");
});

test("a saved test sees a money field in the home's currency", async (context) => {
  const { home, person } = await pricesHome(context, "test-currency");
  const tests = [{ name: "Tea's price", given: [{ table: "items", values: { name: "Tea", price: 1250 } }], steps: [{ expect: { screen: "list", shows: ["€12.50", "Delivery €5.00"] } }] }];
  const outcome = await home.apps.appTests.run({ options: home.options, userId: home.userId, actor: person, via: { kind: "data" } }, { slug: "prices", tests });
  assert.deepEqual(outcome.results, [{ name: "Tea's price", ok: true }]);
});
