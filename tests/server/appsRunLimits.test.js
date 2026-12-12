import assert from "node:assert/strict";
import test from "node:test";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { hasLeaked, runScript } from "../../packages/apps/src/shared/sandbox.js";
import { scriptAnswer } from "../../packages/apps/src/shared/listParts.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";

// The limits that hold while an app runs: a screen keeps at most 1,000 of a script's rows (and reads [{ label, value }]
// as totals' groups), a script's console keeps 50 lines and 4,096 characters, a runtime that can't be freed retires its
// worker (scriptWorker.js reads hasLeaked), and named formulas stop past 32 calls deep even when a stored definition
// got past the save check (D-35, D-78).
const quickjs = await newQuickJSWASMModuleFromVariant(variant);

test("a script's list of a few rows is a screen's rows as they are", () => {
  assert.deepEqual(scriptAnswer([{ n: 1 }, { n: 2 }, { n: 3 }]), { records: [{ n: 1 }, { n: 2 }, { n: 3 }] });
});

test("a script's list of 1,500 rows is a screen's first 1,000, in order", () => {
  const { records } = scriptAnswer(Array.from({ length: 1500 }, (_, index) => ({ n: index })));
  assert.deepEqual(records, Array.from({ length: 1000 }, (_, index) => ({ n: index })));
});

test("a script's { label, value } items are read as totals' groups, a value that isn't a number as nought", () => {
  assert.deepEqual(scriptAnswer([{ label: "A", value: "2" }, { label: "B", value: "x" }]), {
    records: [{ label: "A", value: "2", key: "A", count: 2, total: 2 }, { label: "B", value: "x", key: "B", count: 0, total: 0 }]
  });
});

test("a script's answer that isn't a list is one record", () => {
  assert.deepEqual([scriptAnswer({ a: 1 }), scriptAnswer(7), scriptAnswer(null)], [{ record: { a: 1 } }, { record: { value: 7 } }, { record: { value: null } }]);
});

test("a script's console keeps its first 50 lines", async () => {
  const { logs } = await runScript(quickjs, { code: "function main() { for (let i = 0; i < 60; i++) console.log('line ' + i); return 1 }", input: {} });
  assert.deepEqual(logs, Array.from({ length: 50 }, (_, index) => `line ${index}`));
});

test("a script's console keeps 4,096 characters, the last line cut to fit", async () => {
  const { logs } = await runScript(quickjs, { code: "function main() { for (let i = 0; i < 60; i++) console.log(String(i % 10).repeat(100)); return 1 }", input: {} });
  assert.deepEqual(logs, [...Array.from({ length: 40 }, (_, index) => String(index % 10).repeat(100)), "0".repeat(96)]);
});

// QuickJS refuses to free a runtime a script left handles in (a debug build's check, which this build skips): a stand-in
// module whose runtimes say so on dispose, as that build's do.
const unfreeable = {
  newRuntime: (...args) => {
    const runtime = quickjs.newRuntime(...args);
    const dispose = runtime.dispose.bind(runtime);
    runtime.dispose = () => {
      dispose();
      throw new Error("QuickJSRuntime: objects still alive");
    };
    return runtime;
  }
};

test("a runtime that can't be freed still answers its script, and marks the worker to retire", async () => {
  assert.deepEqual([(await runScript(quickjs, { code: "function main() { return 2 }", input: {} })).value, hasLeaked()], [2, false]);
  assert.deepEqual([(await runScript(unfreeable, { code: "function main() { return 3 }", input: {} })).value, hasLeaked()], [3, true]);
});

test("named formulas calling each other more than 32 deep stop, naming the one past it", () => {
  // f0 calls f1, … f31 calls f32, which gives x: 33 deep, in 33 formulas, past the save check's 30: the guard is for a
  // stored definition that got past it.
  const chain = Object.fromEntries(Array.from({ length: 33 }, (_, level) => [`f${level}`, { params: ["x"], formula: level === 32 ? "=x" : `=f${level + 1}(x)` }]));
  const functions = withNamedFormulas(chain, null);
  assert.throws(() => evaluateFormula({}, "=f0(1.0)", {}, functions), { message: "f32: formulas call each other more than 32 deep." });
  assert.equal(evaluateFormula({}, "=f1(1.0)", {}, functions), 1, "32 deep is the most, and the next use counts from nothing");
});
