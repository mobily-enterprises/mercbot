import assert from "node:assert/strict";
import test from "node:test";
import { tempFolder } from "../support/tempFolder.mjs";

// The browser suite's whole-run bound follows the workers the run gets (playwright.config.mjs): the tests' summed time
// is the same work however many workers share it, so one worker gets the whole of its bound and four a quarter each,
// after the harness's start. The workers are JSKIT's (browserTestWorkers(), which browserTestConfig() gives Playwright):
// the command line's --workers, else the browser workers a test host's runner names in PLAYWRIGHT_WORKERS, else half
// the machine's test budget, or 1 on a managed target. PLAYWRIGHT_PORT is set, so loading the config takes no ports.

const PLAYWRIGHT = ["node", "playwright", "test"];
let loads = 0;

/**
 * playwright.config.mjs as a run with these arguments and this environment reads it.
 * @param {string[]} args
 * @param {Record<string, string | undefined>} [settings]
 * @param {{ cwd?: string }} [where] the folder the run starts in, where JSKIT reads the last run's servers' memory
 */
async function configOf(args, settings = {}, { cwd } = {}) {
  const env = { PLAYWRIGHT_PORT: "20000", PLAYWRIGHT_WORKERS: undefined, PLAYWRIGHT_BASE_URL: undefined, PLAYWRIGHT_WORKER_TARGETS: undefined, TEST_PARALLEL_INDEX: undefined, ...settings };
  const saved = { argv: process.argv, cwd: process.cwd(), env: Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]])) };
  process.argv = [...PLAYWRIGHT, ...args];
  if (cwd) process.chdir(cwd);
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    loads += 1;
    return await import(`../../playwright.config.mjs?load=${loads}`);
  } finally {
    process.chdir(saved.cwd);
    process.argv = saved.argv;
    for (const [name, value] of Object.entries(saved.env)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

// JSKIT's own bound for a whole browser run (browserTestConfig()): 80 worker-minutes, never under 20 minutes.
const bound = (workers) => Math.max(20 * 60_000, Math.ceil((80 * 60_000) / workers));

test("the whole run's bound is JSKIT's: 80 worker-minutes, never under 20 minutes", async () => {
  const one = await configOf(["--workers=1"]);
  assert.deepEqual([one.default.workers, one.default.globalTimeout], [1, bound(1)]);
  const four = await configOf(["-j", "4"]);
  assert.deepEqual([four.default.workers, four.default.globalTimeout], [4, bound(4)]);
});

test("without --workers, the bound follows the workers JSKIT gives the run", async (context) => {
  // Half the budget, or fewer where the last run's servers' memory says the machine holds fewer (JSKIT's): started in a
  // folder where no run has recorded its servers' memory, the run takes half the budget.
  const unrecorded = await tempFolder(context, "mercbot-playwright-config-");
  const budget = await configOf([], { V64_TEST_CONCURRENCY: "6" }, { cwd: unrecorded });
  assert.deepEqual([budget.default.workers, budget.default.globalTimeout], [3, bound(3)]);
  // 26 Nov: on a host of 8 threads, a run holding all 3 of its heavy slots took the CPU budget of all 8 as its browser
  // workers, each a browser and a Test Preview, and every test took 6 to 7 times its time alone. The host's runner names
  // the browser workers, one per heavy slot the run holds, and they and the bound follow it.
  const held = await configOf([], { PLAYWRIGHT_WORKERS: "3", V64_TEST_CONCURRENCY: "8" });
  assert.deepEqual([held.default.workers, held.default.globalTimeout], [3, bound(3)], "the runner's browser workers, and the bound for them");
  const managed = await configOf([], { PLAYWRIGHT_BASE_URL: "http://127.0.0.1:9", V64_TEST_CONCURRENCY: "3" });
  assert.deepEqual([managed.default.workers, managed.default.globalTimeout], [1, bound(1)]);
});
