import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, formatMoney, isCurrency, moneyPrefix, showValue, useCurrencySource } from "../../packages/apps/src/shared/formulas.js";
import { limitProblem } from "../../packages/apps/src/shared/fieldChecks.js";
import { createHomeZone, currencyInUse } from "../../packages/apps/src/server/homeZone.js";

// Money in the home's currency: kept in whole cents, it shows with the currency's sign ("€1,234.56") wherever it shows
// (a field's value, formatMoney in a formula, a field's own check), and bare ("1,234.56") while the home has none. On
// the server a call working in a home holds the home's currency for everything it does, as it holds its time zone.
const money = { key: "amount", type: "money" };

test("money shows in the home's currency, and bare while it has none", (context) => {
  context.after(() => useCurrencySource(currencyInUse));
  useCurrencySource(() => "EUR");
  assert.deepEqual([formatMoney(123456), showValue(money, 123456), evaluateFormula({}, "=formatMoney(123456.0)", {}), moneyPrefix()], ["€1,234.56", "€1,234.56", "€1,234.56", "€"]);
  useCurrencySource(() => "AUD");
  assert.deepEqual([formatMoney(-500), formatMoney(-0), moneyPrefix()], ["-A$5.00", "A$0.00", "A$"]);
  useCurrencySource(() => null);
  assert.deepEqual([formatMoney(123456), showValue(money, 123456), moneyPrefix()], ["1,234.56", "1,234.56", ""]);
  useCurrencySource(() => "NOPE");
  assert.equal(formatMoney(123456), "1,234.56", "a code that isn't a currency shows it bare");
});

test("a field's own check names its limit in the home's currency", (context) => {
  context.after(() => useCurrencySource(currencyInUse));
  useCurrencySource(() => "GBP");
  assert.equal(limitProblem({ ...money, options: { max: 10000 } }, 20000), "must be at most £100.00.");
});

test("a currency is one the system knows, by its upper-case code", () => {
  assert.deepEqual(["EUR", "AUD", "JPY", "eur", "EURO", "XYZ", "", null].map(isCurrency), [true, true, true, false, false, false, false, false]);
});

test("a call working in a home shows money in the home's currency, and none outside it", async () => {
  useCurrencySource(currencyInUse);
  const auditEvents = { create: async () => {} };
  const homeZone = createHomeZone({ resources: { appSettings: { query: async () => ({ records: [{ timeZone: null, currency: "CHF" }] }) }, auditEvents } });
  const options = { context: { workspace: { id: "3" } } };
  assert.equal(await homeZone.inHomeZone(options, async () => showValue(money, 250)), "CHF\u00a02.50", "the code and the amount, a no-break space between them");
  assert.equal(await homeZone.currencyOf(options), "CHF");
  assert.equal(showValue(money, 250), "2.50");
});
