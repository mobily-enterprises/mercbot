import assert from "node:assert/strict";
import test from "node:test";
import ClientRunReport from "../../tools/clientRunReport.mjs";

// The client suite's whole-run bound and its slowest files and tests (tools/clientRunReport.mjs, a Vitest reporter
// vite.config.mjs gives `npm run test:client`). Vitest is the edge here: its test modules and cases are given as Vitest
// hands them to a reporter (relativeModuleId, state(), diagnostic(), children.allTests()). The bound runs on a clock the
// test moves; the process's exit and its output are watched, never taken.

/** A test module as Vitest reports one: its file, its state, its time and its tests' (null for one that didn't run). */
function testModule(file, ms, tests, state = "passed") {
  const cases = Object.entries(tests).map(([fullName, duration]) => ({ fullName, diagnostic: () => (duration === null ? undefined : { duration }) }));
  return {
    moduleId: `/app/${file}`,
    relativeModuleId: file,
    state: () => state,
    diagnostic: () => ({ duration: ms }),
    children: { allTests: () => cases.values() }
  };
}

/** process.exit, console.error and console.log watched for this test, and setTimeout on a clock it moves. */
function watched(context) {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const exits = context.mock.method(process, "exit", () => {});
  const errors = context.mock.method(console, "error", () => {});
  const logged = context.mock.method(console, "log", () => {});
  return {
    exits: () => exits.mock.calls.map((call) => call.arguments[0]),
    errors: () => errors.mock.calls.map((call) => call.arguments.join(" ")),
    output: () => logged.mock.calls.map((call) => call.arguments.join(" "))
  };
}

test("a client run still going at its bound stops with exit status 1, naming the files still running", (context) => {
  const seen = watched(context);
  const report = new ClientRunReport({ boundMs: 10 * 60_000 });
  report.onTestRunStart([]);
  const hanging = testModule("tests/client/hangs.vitest.js", 0, {});
  const done = testModule("tests/client/done.vitest.js", 40, {});
  for (const file of [hanging, done, testModule("tests/client/also.vitest.js", 0, {})]) report.onTestModuleStart(file);
  report.onTestModuleEnd(done);
  context.mock.timers.tick(10 * 60_000 - 1);
  assert.deepEqual(seen.exits(), [], "still running a moment before its bound");
  context.mock.timers.tick(1);
  assert.deepEqual(seen.errors(), ["The client tests ran past their bound of 10 minutes, so the run stopped. Still running: tests/client/also.vitest.js, tests/client/hangs.vitest.js."]);
  assert.deepEqual(seen.exits(), [1]);
});

test("a client run that ends within its bound is never stopped", (context) => {
  const seen = watched(context);
  const report = new ClientRunReport({ boundMs: 10 * 60_000 });
  report.onTestRunStart([]);
  report.onTestRunEnd([testModule("tests/client/one.vitest.js", 12, { "opens": 12 })], [], "passed");
  context.mock.timers.tick(60 * 60_000);
  assert.deepEqual([seen.exits(), seen.errors()], [[], []]);
});

test("a client run ends with its ten slowest files and its ten slowest tests, slowest first", (context) => {
  const seen = watched(context);
  const report = new ClientRunReport({ boundMs: 10 * 60_000 });
  report.onTestRunStart([]);
  const modules = Array.from({ length: 12 }, (_, index) => testModule(`tests/client/f${String(index).padStart(2, "0")}.vitest.js`, (index + 1) * 100,
    { [`test ${index} a`]: index * 10 + 1.4, [`test ${index} b`]: index * 10 + 5 }));
  report.onTestRunEnd(modules, [], "passed");
  assert.deepEqual(seen.output(), [[
    "The 10 slowest client test files:",
    ...[11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((index) => `  ${String((index + 1) * 100).padStart(6)} ms  tests/client/f${String(index).padStart(2, "0")}.vitest.js`),
    "The 10 slowest client tests:",
    "     115 ms  tests/client/f11.vitest.js > test 11 b",
    "     111 ms  tests/client/f11.vitest.js > test 11 a",
    "     105 ms  tests/client/f10.vitest.js > test 10 b",
    "     101 ms  tests/client/f10.vitest.js > test 10 a",
    "      95 ms  tests/client/f09.vitest.js > test 9 b",
    "      91 ms  tests/client/f09.vitest.js > test 9 a",
    "      85 ms  tests/client/f08.vitest.js > test 8 b",
    "      81 ms  tests/client/f08.vitest.js > test 8 a",
    "      75 ms  tests/client/f07.vitest.js > test 7 b",
    "      71 ms  tests/client/f07.vitest.js > test 7 a"
  ].join("\n")]);
});

test("a listing of the client tests, which runs none, says nothing of times", (context) => {
  const seen = watched(context);
  const report = new ClientRunReport({ boundMs: 10 * 60_000 });
  report.onTestRunEnd([testModule("tests/client/one.vitest.js", 0, { "opens": null }, "queued")], [], "passed");
  assert.deepEqual(seen.output(), []);
});

test("the client run's report refuses to start without its bound", () => {
  assert.throws(() => new ClientRunReport({}), { message: "The client run's report needs its bound, boundMs, in whole milliseconds." });
});
