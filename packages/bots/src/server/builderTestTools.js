import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { TEST_LIMITS, checkAppTests, expandApp, testKey } from "@local/apps/shared";

// The Builder's tools for an app's own tests (D-175): keeping a tryout that worked as a test, and running them.

/** A test as the Builder sends it, without what it left empty. */
const testOf = ({ name, today, given, steps, expect }) => ({
  name,
  ...(today ? { today } : {}),
  ...(given?.length ? { given } : {}),
  steps,
  ...(expect && Object.keys(expect).length ? { expect } : {})
});

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const APP_TEST_SAVE_INPUT = z.object({
  slug: z.string().min(1).max(64).describe("The app's slug"),
  name: z.string().min(1).max(TEST_LIMITS.name).describe("What the test proves, in words people read; the same name replaces that test"),
  today: z.string().max(10).optional().describe("The day it runs on, \"YYYY-MM-DD\", for a test about dates: it passes on any day it's replayed"),
  steps: z.array(z.object({
    screen: z.string().max(64).optional().describe("The screen's key: only for the first step when it isn't the home screen"),
    press: z.string().max(200).optional().describe("A button's label, or its press path from app_try's answer"),
    list: z.string().max(200).optional().describe("The list a press is on (a row's, or a line items part's own), by its heading, tab title or query"),
    typed: z.string().max(500).optional().describe("What's typed into a quick-add box before its Enter is pressed"),
    values: z.record(z.string(), z.any()).optional().describe("A form's values by field name"),
    row: z.union([z.record(z.string(), z.any()), z.string().max(64)]).optional().describe("The row a press is on, named by what it shows, a field of its table and its value: { \"name\": \"Milk\" }"),
    params: z.record(z.string(), z.any()).optional(),
    state: z.record(z.string(), z.any()).optional(),
    expect: z.record(z.string(), z.any()).optional().describe("What to check after this step: saved, shows, hides, notify, screen")
  }).passthrough()).min(1).max(TEST_LIMITS.steps).describe("The steps, in order: at most 10"),
  expect: z.record(z.string(), z.any()).optional().describe("What to check after the last step, as a step's expect"),
  given: z.array(z.object({ table: z.string().min(1).max(64), values: z.record(z.string(), z.any()) })).max(TEST_LIMITS.given).optional().describe("The records the test starts with")
});
const APP_TEST_RUN_INPUT = z.object({
  slug: z.string().min(1).max(64).describe("The app's slug"),
  name: z.string().max(TEST_LIMITS.name).optional().describe("One test's name; all of the app's tests when left out")
});

/**
 * The Builder's test tools, given what they share with its other tools.
 * @param {object} shared
 * @param {import("@local/apps/server/types").Apps} shared.apps
 * @param {import("./types.js").CallOptions} shared.call the turn's call options: everything in its home
 * @param {() => Promise<{ type: string, id: string, name: string }>} shared.actor the bot, as the audit names it
 * @param {() => Promise<object>} shared.ctx the data gate's context for this bot
 * @param {import("./types.js").ToolFailure} shared.failed
 */
export function buildBuilderTestTools({ apps, call, actor, ctx, failed }) {
  const { apps: appStore } = apps;

  async function appTestSave({ slug, name, today, steps, expect, given }) {
    try {
      const { definition, version, tables } = await appStore.get(slug, { version: "draft" }, call);
      if (!version?.draft) return { error: "This app has no draft yet: save a draft first, then keep a tryout as a test." };
      const test = testOf({ name, today, given, steps, expect });
      const own = Array.isArray(definition.tests) ? definition.tests : [];
      const replaces = own.some((entry) => testKey(entry.name) === testKey(name));
      const tests = replaces ? own.map((entry) => (testKey(entry.name) === testKey(name) ? test : entry)) : [...own, test];
      const problems = [];
      // Its presses are checked on the screens as they run, a records piece as its parts (its Add, its dialog's form), as
      // the save check and the run check them.
      const running = expandApp(definition, tables.filter((table) => !table.obsolete));
      checkAppTests({ ...running, tests }, { report: (path, message) => problems.push({ path, message }) });
      if (problems.length) return { status: "not saved", errors: problems.slice(0, 20), note: "Fix these and send the test again." };
      const outcome = await apps.appTests.run(await ctx(), { slug, tests: [test] });
      const [result] = outcome.results;
      if (!result.ok) {
        return {
          status: "not saved: the test fails",
          failure: result.why,
          note: "A test is saved only when it passes. Fix the app (app_save_draft), or what the test presses or expects (try it with app_try first), and send it again."
        };
      }
      // Keeping a test moves no screen: an app saved before D-211 isn't asked for its inner screens' parents here. It keeps
      // the draft's summary of its change, which the draft's card and its version show: a test is no change of the app's.
      const saved = await appStore.saveDraft(await actor(), slug, { ...definition, tests }, version.summary ?? "", call, { movesNoScreen: true });
      if (saved.errors.length) return { status: "not saved", errors: saved.errors.slice(0, 20) };
      return {
        status: replaces ? "test replaced" : "test saved",
        test: name,
        tests: tests.length,
        ...(result.wouldHave ? { wouldHave: result.wouldHave } : {}),
        note: `It passes, and it's in the draft with the app's other ${tests.length - 1} test${tests.length === 2 ? "" : "s"}; it runs with each save and before the person publishes. Keep tests few: one for each thing a person does.`
      };
    } catch (error) {
      return failed(error);
    }
  }
  /** Runs one of the app's tests, or all of them, on the draft, as a save does (D-175). */
  async function appTestRun({ slug, name }) {
    try {
      const { definition } = await appStore.get(slug, { version: "draft" }, call);
      if (!definition?.tests?.length) return { status: "no tests", note: "This app has no tests yet: after a tryout with app_try works, keep it with app_test_save." };
      const outcome = await apps.appTests.run(await ctx(), { slug, ...(name ? { only: name } : {}) });
      return {
        status: outcome.passed ? "all pass" : "some fail",
        line: outcome.line,
        results: outcome.results.map(({ name: testName, ok, why, wouldHave }) => ({
          name: testName,
          ok,
          ...(ok ? {} : { why }),
          ...(wouldHave ? { wouldHave } : {})
        })),
        ...(outcome.stopped ? { stopped: outcome.stopped } : {}),
        note: outcome.passed ? "Every test passes." : "Fix the app with app_save_draft, or the test with app_test_save, until they pass: the person can't publish while one fails."
      };
    } catch (error) {
      return failed(error);
    }
  }

  return Object.freeze({
    appTestSave: createTool(
      Object.freeze({
        id: "app_test_save",
        description:
          "Builder: keep a tryout that worked as one of the app's tests, so it can be replayed with no AI and no browser: on every save, before the " +
          "person publishes, and when the app is updated from its template. Give the app's slug, a short name in words people read (\"Ticking an item buys it\"), " +
          "and steps: the same inputs as app_try, in order, each { screen?, press?, list?, typed?, values?, row?, params?, state?, expect? }. A step goes on from the screen " +
          "the one before ended on, so give screen only for the first step when it isn't the home screen. Name a row by what it shows, { \"name\": \"Milk\" }, never by an id: by a field of its table and its value. " +
          "A test starts with no records: put the ones it needs in given, [{ table, values }] (a link field takes the title of a record given earlier). " +
          "expect says what to check, on a step or, for the last step, on the whole test: saved [{ table, action: create | update | markObsolete, values? }] " +
          "(each must have been saved by that step; [] means nothing was), shows [texts the screen must show], hides [texts it must not], notify (the notice) and screen (where it ended). " +
          "Every test needs at least one expect. The test runs first on practice data of its own, and is saved only if it passes; otherwise the failure comes back. " +
          "A test about dates gives today (\"2026-06-01\"), the day it runs on, and its given records' dates around it, so it passes on whatever day it's replayed. " +
          "A name you've used replaces that test. At most 20 tests in an app and 10 steps in a test: keep them few, one for each thing a person does, and test what a person does and sees, never how it looks. " +
          "Example: { slug: \"shopping\", name: \"Typing 2 milk adds it\", steps: [{ press: \"Add to the list (Enter)\", typed: \"2 milk\", expect: { saved: [{ table: \"wants\", action: \"create\", values: { amount: 2 } }], notify: \"Added Milk\" } }], expect: { shows: [\"Milk\"] } }",
        inputSchema: APP_TEST_SAVE_INPUT,
        execute: (input, options) => appTestSave(input, options)
      })
    ),
    appTestRun: createTool(
      Object.freeze({
        id: "app_test_run",
        description:
          "Builder: run one of an app's saved tests (give its name), or all of them (leave the name out), on the draft, with no AI and no browser, each on practice data of its own: " +
          "nothing real changes and nothing is sent. It answers which pass and, for the first that fails, what went wrong in plain words. " +
          "Run it after changing an app that has tests; the person can't publish while one fails.",
        inputSchema: APP_TEST_RUN_INPUT,
        execute: (input, options) => appTestRun(input, options)
      })
    )
  });
}
