// The client suite's whole-run bound and its slowest files and tests (vite.config.mjs `test.reporters`, beside Vitest's
// own report), as JSKIT's `jskit test` gives the node suites theirs (README, "Check changes").
//
// Vitest bounds each test (its `testTimeout`) but not the run: a file that never settles outside a test (an import, a
// worker that stays alive) would hold `npm run test:client`, and `npm run verify` with it, for good. So the run has a
// coarse bound, which only something clearly broken trips: past it, the run stops with exit status 1, naming the files
// still running. A run that ends lists its ten slowest files and its ten slowest tests, so a test that got slow shows.

const SLOWEST = 10;

const minutes = (ms) => `${ms / 60_000} minute${ms === 60_000 ? "" : "s"}`;
const line = ({ ms, name }) => `  ${String(Math.round(ms)).padStart(6)} ms  ${name}`;

/** The `count` slowest of `timed`, slowest first, names in order between equal times. */
function slowest(timed, count) {
  return [...timed].sort((a, b) => b.ms - a.ms || (a.name < b.name ? -1 : 1)).slice(0, count);
}

/** A Vitest reporter (`["./tools/clientRunReport.mjs", { boundMs }]`): the run's bound, and its slowest at its end. */
export default class ClientRunReport {
  /** @param {{ boundMs: number }} options the whole run's bound */
  constructor({ boundMs } = {}) {
    if (!Number.isInteger(boundMs) || boundMs < 1) throw new Error("The client run's report needs its bound, boundMs, in whole milliseconds.");
    this.boundMs = boundMs;
    this.running = new Map();
    this.timer = null;
  }

  onTestRunStart() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const files = [...this.running.values()].sort();
      console.error(`The client tests ran past their bound of ${minutes(this.boundMs)}, so the run stopped. ` +
        `Still running: ${files.length ? files.join(", ") : "no test file; Vitest itself"}.`);
      process.exit(1);
    }, this.boundMs);
    this.timer.unref?.();
  }

  onTestModuleStart(testModule) {
    this.running.set(testModule.moduleId, testModule.relativeModuleId);
  }

  onTestModuleEnd(testModule) {
    this.running.delete(testModule.moduleId);
  }

  onTestRunEnd(testModules) {
    clearTimeout(this.timer);
    this.timer = null;
    const files = [];
    const tests = [];
    for (const testModule of testModules) {
      for (const testCase of testModule.children.allTests()) {
        const diagnostic = testCase.diagnostic();
        if (diagnostic) tests.push({ name: `${testModule.relativeModuleId} > ${testCase.fullName}`, ms: diagnostic.duration });
      }
      if (testModule.state() !== "queued" && testModule.state() !== "pending") {
        files.push({ name: testModule.relativeModuleId, ms: testModule.diagnostic().duration });
      }
    }
    // A listing (`vitest list`) runs nothing, and says nothing here.
    if (tests.length === 0) return;
    console.log([
      `The ${Math.min(SLOWEST, files.length)} slowest client test files:`,
      ...slowest(files, SLOWEST).map(line),
      `The ${Math.min(SLOWEST, tests.length)} slowest client tests:`,
      ...slowest(tests, SLOWEST).map(line)
    ].join("\n"));
  }
}
