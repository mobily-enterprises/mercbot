import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { orderTotal } from "./orders.js";
import { invoiceLine } from "./invoice.js";
import { bigOrders } from "./report.js";
test("judge", () => {
  assert.equal(orderTotal([{ price: 10, qty: 2 }]), 20);
  assert.equal(orderTotal([{ price: 10, qty: 2 }], 0.25), 15);
  assert.equal(invoiceLine("Ana", [{ price: 1.5, qty: 2 }]), "Ana: 3.00");
  assert.deepEqual(bigOrders([{ id: "a", items: [{ price: 50, qty: 3 }] }, { id: "b", items: [{ price: 1, qty: 1 }] }], 100), ["a"]);
  for (const file of readdirSync(".").filter((name) => name.endsWith(".js"))) assert.ok(!readFileSync(file, "utf8").includes("calcTotal"), file);
});

/** Whether `code` calls orderTotal with a second argument: a comma inside its call's own parentheses. */
function callsWithDiscount(code) {
  for (let at = code.indexOf("orderTotal("); at >= 0; at = code.indexOf("orderTotal(", at + 1)) {
    let depth = 0;
    for (const char of code.slice(at + "orderTotal".length)) {
      if ("([{".includes(char)) depth += 1;
      else if (")]}".includes(char)) depth -= 1;
      else if (char === "," && depth === 1) return true;
      if (depth === 0) break;
    }
  }
  return false;
}
// The prompt asks for tests of the discount, and `node --test` passing.
test("a test gives orderTotal a discount", () => {
  const tests = readdirSync(".").filter((name) => name.endsWith(".test.js"));
  assert.ok(tests.some((name) => callsWithDiscount(readFileSync(name, "utf8"))), `no test calls orderTotal with a discount: ${tests.join(", ")}`);
});
test("the workspace's tests pass", () => {
  // Run as on its own, on only what running needs: a run that inherits this one's NODE_TEST_CONTEXT exits 0 whatever its tests do.
  const env = Object.fromEntries(["PATH", "HOME", "LANG"].filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]));
  const run = spawnSync(process.execPath, ["--test"], { encoding: "utf8", env });
  assert.equal(run.status, 0, run.stdout);
});
