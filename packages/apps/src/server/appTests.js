import { checkAppTests, sameValue, setsOf, testKey } from "../shared/appTests.js";
import { buttonsOf, onList } from "../shared/presses.js";
import { expandLines } from "../shared/lines.js";
import { GateError, isRefusal } from "./validate.js";
import { onDay } from "./homeZone.js";
import { withMemo } from "./operationMemo.js";

// An app's own tests, replayed (D-175). A test is the Builder's tryouts (trial.js, D-71) kept: its steps are app_try's
// own inputs, in order, and it passes while what they save and what the screen then shows is what the test says. Each
// test runs, with no AI and no browser, on a copy of the app's data of its own: empty (it starts from what it
// `given`), isolated (the next test never sees it), made for the run and dropped after it, and never the person's real
// data or the draft's own practice copy, which a person may be looking at. It is practice mode, so a button that would ask
// a bot or send something is only recorded as "would have", never run.
//
// The budget keeps them light: 5 seconds a test and 60 a run (a busy server's replay never blocks a Publish),
// counted on the clock `now` gives, and checked before each
// step, so a step that has begun finishes (a script holds its own limits). A test that goes past its own seconds fails,
// naming the step; a run that goes past its own stops there and says so.
const TEST_MS = 5000;
const RUN_MS = 60000;
// What the screen's description holds besides what it shows: where to press, what to type into, where it sits.
const NOT_SHOWN = new Set(["press", "presses", "bind", "enter", "rowClick", "swipe", "undo", "where", "in", "form", "id", "table", "list", "chips", "select", "chart", "totals", "screen", "params", "dialog", "view"]);
const ACTION_WORDS = { create: "a create", update: "an update", markObsolete: "a mark obsolete" };

/** Every text a screen's description shows (parts the screen hides left out), for `shows` and `hides`. */
export function shownTexts(shown) {
  const texts = [];
  const walk = (value, key = null) => {
    if (typeof value === "string") {
      if (!NOT_SHOWN.has(key) && value.trim()) texts.push(value);
    } else if (Array.isArray(value)) {
      value.forEach((item) => walk(item, key));
    } else if (value && typeof value === "object" && value.hidden !== true) {
      for (const [entry, inner] of Object.entries(value)) if (!NOT_SHOWN.has(entry)) walk(inner, entry);
    }
  };
  walk(shown?.parts);
  return texts;
}

/** What a save made, by field: a create's values, an update's new values (the trial shows each as [before, after]). */
const madeOf = (saved) => (saved.action === "update"
  ? Object.fromEntries(Object.entries(saved.changed ?? {}).map(([key, change]) => [key, Array.isArray(change) ? change[1] : change]))
  : saved.values ?? {});

/** A test's starting records that can't be made as it says: the test fails, in these words. */
class SeedFailed extends Error {}

/** The live field a test's values name: a field added later may take the name of one removed, which the table still holds. */
const liveField = (table, key) => table?.fields.find((candidate) => !candidate.obsolete && candidate.key === key);

/**
 * The id of the starting record (`made`, by table) a link field names by the title it shows, or null when none is called
 * that: a test names a record by its title, never by an id it can't know.
 */
function startingId(made, tables, field, title) {
  const target = tables.find((candidate) => candidate.id === field.options?.target);
  const titleKey = target?.fields.find((candidate) => candidate.id === target.titleFieldId)?.key;
  return (made.get(target?.key) ?? []).find((row) => sameValue(row.values[titleKey], title))?.id ?? null;
}

/**
 * The table of the form whose button a step presses (on the list it names, when it does), or null: a new record's table,
 * or the record its data names. Its `values` are that form's, by field name. On the screen as it runs, its line items'
 * forms too (lines.js).
 */
function formTableOf(definedScreen, press, tables, list = null) {
  const screen = expandLines(definedScreen);
  const wanted = String(press ?? "").trim().toLowerCase();
  const button = onList(screen, buttonsOf(screen), list).find((entry) => entry.form && (entry.press === press || String(entry.label ?? "").trim().toLowerCase() === wanted));
  if (!button) return null;
  const form = button.press.replace(/\/buttons\/\d+\/do$/u, "").split("/").reduce((node, part) => node?.[/^\d+$/u.test(part) ? Number(part) : part], screen);
  const source = form?.table ?? screen?.data?.[/^=\s*data\.(\w+)/u.exec(String(form?.record ?? ""))?.[1]];
  const key = typeof source === "string" ? source : source?.record ?? source?.from;
  return tables.find((table) => table.key === key) ?? null;
}

const valuesWords = (values) => Object.entries(values || {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key} ${value === null ? "empty" : typeof value === "string" ? value : JSON.stringify(value)}`).join(" and ");

/**
 * An app's tests, run (see above).
 * @param {object} dependencies
 * @param {import("./types.js").AppStore} dependencies.apps
 * @param {import("./types.js").Trial} dependencies.trial
 * @param {import("./types.js").DataGate} dependencies.gate
 * @param {import("./types.js").Practices} dependencies.practices
 * @param {() => number} [dependencies.now] the clock the budgets are counted on, in milliseconds
 */
export function createAppTests({ apps, trial, gate, practices, now = () => performance.now() }) {
  /**
   * Whether a save the step made is what the test expected: its table and action, and each value it names, a link by the
   * title it shows.
   */
  async function matchesSaved(pctx, tables, expected, saved) {
    if (saved.table !== expected.table || saved.action !== expected.action) return false;
    const table = tables.find((entry) => entry.key === saved.table);
    const made = madeOf(saved);
    for (const [key, wanted] of Object.entries(expected.values || {})) {
      if (sameValue(made[key], wanted)) continue;
      const field = liveField(table, key);
      const target = field?.type === "link" ? tables.find((entry) => entry.id === field.options?.target) : null;
      const linked = target && made[key] ? await gate.get(pctx, target.id, made[key]).catch(() => null) : null;
      if (!linked || !sameValue(linked[target.titleFieldId], wanted)) return false;
    }
    return true;
  }

  /** What a step's `expect` finds wrong with what happened, in a sentence, or null when it holds. */
  async function unmet(expect, { pctx, tables, result }) {
    const saved = result.pressed?.saved ?? [];
    if (expect.saved !== undefined) {
      if (!expect.saved.length && saved.length) {
        return `expected nothing to be saved; it saved ${saved.map((entry) => `${ACTION_WORDS[entry.action] ?? entry.action} in ${entry.table}`).join(", ")}.`;
      }
      for (const wanted of expect.saved) {
        let found = false;
        for (const entry of saved) found = found || await matchesSaved(pctx, tables, wanted, entry);
        if (found) continue;
        const asked = `${ACTION_WORDS[wanted.action] ?? wanted.action} in ${wanted.table}${wanted.values && Object.keys(wanted.values).length ? ` with ${valuesWords(wanted.values)}` : ""}`;
        const instead = saved.map((entry) => `${ACTION_WORDS[entry.action] ?? entry.action} in ${entry.table}${valuesWords(madeOf(entry)) ? ` (${valuesWords(madeOf(entry))})` : ""}`);
        return `expected ${asked}; ${saved.length ? `it saved ${instead.join(", ")} instead` : "none was saved"}.`;
      }
    }
    const texts = shownTexts(result.shown);
    const lower = texts.map((text) => text.toLowerCase());
    const sees = (text) => lower.some((line) => line.includes(String(text).trim().toLowerCase()));
    const brief = () => `${texts.slice(0, 8).map((text) => `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`).join(", ") || "nothing"}${texts.length > 8 ? ", …" : ""}`;
    for (const text of expect.shows ?? []) if (!sees(text)) return `expected the screen ${result.shown.screen} to show "${text}"; it shows ${brief()}.`;
    for (const text of expect.hides ?? []) if (sees(text)) return `expected the screen ${result.shown.screen} not to show "${text}", but it does.`;
    if (expect.notify !== undefined) {
      const notices = (result.pressed?.effects ?? []).filter((effect) => effect.notify).map((effect) => String(effect.notify));
      if (!notices.some((notice) => notice.toLowerCase().includes(expect.notify.trim().toLowerCase()))) {
        return `expected the notice "${expect.notify}"; ${notices.length ? `it said ${notices.map((notice) => `"${notice}"`).join(", ")}` : "there was none"}.`;
      }
    }
    if (expect.screen !== undefined && result.shown.screen !== expect.screen) return `expected to end on the screen ${expect.screen}; it ended on ${result.shown.screen}.`;
    return null;
  }

  /** The records a test starts with, made as a person's own through the gate; a link by the title of one made before it. */
  async function seed(pctx, tables, given) {
    const made = new Map();
    for (const [index, entry] of given.entries()) {
      const table = tables.find((candidate) => !candidate.obsolete && candidate.key === entry.table);
      const at = `starting record ${index + 1} (${entry.table})`;
      if (!table) throw new SeedFailed(`${at}: there is no table "${entry.table}".`);
      const values = { ...entry.values };
      for (const [key, value] of Object.entries(values)) {
        const field = liveField(table, key);
        if (field?.type !== "link" || typeof value !== "string" || !value) continue;
        values[key] = startingId(made, tables, field, value);
        if (!values[key]) throw new SeedFailed(`${at}: no earlier starting record of ${tables.find((candidate) => candidate.id === field.options?.target)?.key ?? "the linked table"} is called "${value}" for ${key} to link to.`);
      }
      try {
        const record = await gate.create(pctx, table.key, values);
        made.set(table.key, [...(made.get(table.key) ?? []), { values, id: String(record.id) }]);
      } catch (error) {
        if (!isRefusal(error)) throw error; // the server's own failure stays itself
        throw new SeedFailed(`${at} couldn't be added: ${error.message}`);
      }
    }
    pctx.practice.changes.length = 0;
    return made;
  }

  /**
   * A step's form values as a person picks them: a link field named by the title of a starting record, as `given` names
   * one, picks that record. A title no starting record has fails the step, in these words.
   */
  function picked(values, table, tables, made) {
    if (!values || !table) return { values };
    const chosen = { ...values };
    for (const [key, value] of Object.entries(values)) {
      const field = liveField(table, key);
      if (field?.type !== "link" || typeof value !== "string" || !value) continue;
      chosen[key] = startingId(made, tables, field, value);
      if (!chosen[key]) return { why: `no starting record of ${tables.find((candidate) => candidate.id === field.options?.target)?.key ?? "the linked table"} is called "${value}" for ${key} to pick.` };
    }
    return { values: chosen };
  }

  /** One test, on the copy: `{ name, ok, step?, why?, wouldHave? }`. */
  async function runOne(ctx, { slug, home, tables, test, copy, deadline, prepared }) {
    const started = now();
    const wouldHave = [];
    const failed = (step, words) => ({
      name: test.name,
      ok: false,
      ...(step ? { step } : {}),
      why: `Test "${test.name}"${step ? `, step ${step}` : ""}: ${words}`,
      ...(wouldHave.length ? { wouldHave } : {})
    });
    // Inside a caller's transaction (ctx.txOptions, as a script run's) the copy is read and written there, so a step sees its own writes.
    const tctx = { ...ctx, testCopy: copy };
    const pctx = { ...tctx, practice: copy.practice() };
    // Where the test is, as a person in the app would be: the screen, its parameters and what its parts hold, which a press carries on.
    let at = { screen: home, params: {}, state: {} };
    let made;
    try {
      made = await seed(pctx, tables, test.given ?? []);
    } catch (error) {
      if (!(error instanceof SeedFailed)) throw error;
      return failed(null, error.message);
    }
    for (const [index, step] of test.steps.entries()) {
      const place = index + 1;
      if (now() - started > TEST_MS) return failed(place, `it took longer than its ${TEST_MS / 1000} seconds, so it was stopped before this step: keep a test to one thing.`);
      if (now() > deadline) return failed(place, `the app's tests ran out of their ${RUN_MS / 1000} seconds before this step.`);
      const screen = step.screen ?? at.screen;
      const same = screen === at.screen;
      const state = { ...(same ? at.state : {}), ...step.state };
      const stepScreen = prepared.definition?.screens?.[screen];
      const formTable = step.values && step.press ? formTableOf(stepScreen, step.press, tables, step.list ?? null) : null;
      const form = picked(step.values, formTable, tables, made);
      if (form.why) return failed(place, form.why);
      let result;
      try {
        result = await trial.tryScreen(tctx, {
          slug,
          screen,
          params: step.params ?? (same ? at.params : {}),
          state,
          press: step.press,
          list: step.list ?? null,
          values: form.values,
          row: step.row,
          typed: step.typed
        }, { prepared });
      } catch (error) {
        // A refusal fails the test in its words; the server's own failure (the database gone) is no failing test.
        if (!isRefusal(error)) throw error;
        return failed(place, error.message);
      }
      const { pressed, shown } = result;
      for (const sent of pressed?.wouldSend ?? []) wouldHave.push(`asked ${sent.bot}: ${sent.task}`);
      for (const sent of pressed?.simulated ?? []) wouldHave.push(typeof sent === "string" ? sent : JSON.stringify(sent));
      if (pressed && !pressed.ok) return failed(place, `pressing "${pressed.button}" was refused: ${pressed.error}`);
      const broken = [...(shown.queryErrors ?? []).map((entry) => `${entry.query}: ${entry.error}`), ...(shown.formulaErrors ?? []).map((entry) => `${entry.at}: ${entry.error}`)];
      if (broken.length) return failed(place, `the screen ${shown.screen} has a problem: ${broken.slice(0, 3).join("; ")}.`);
      const final = index === test.steps.length - 1;
      for (const expect of [step.expect, ...(final ? [test.expect] : [])].filter(Boolean)) {
        const words = await unmet(expect, { pctx, tables, result });
        if (words) return failed(place, words);
      }
      // A press that goes to a screen starts it afresh; any other leaves the screen as it was, with what the press set.
      const went = (pressed?.effects ?? []).some((effect) => effect.go);
      at = { screen: shown.screen, params: shown.params ?? {}, state: went ? {} : { ...state, ...setsOf(pressed?.effects) } };
    }
    if (now() - started > TEST_MS) return failed(test.steps.length, `it took longer than its ${TEST_MS / 1000} seconds: keep a test to one thing.`);
    return { name: test.name, ok: true, ...(wouldHave.length ? { wouldHave } : {}) };
  }

  /**
   * Runs an app's tests on its draft: all of them, one by name (`only`), or the `tests` given instead of the stored ones
   * (a test being saved). Answers `{ passed, total, ran, results, line, stopped? }`: `results` has one entry for each test,
   * with the first thing wrong in plain words, `line` is "Tests: 4 of 5 pass", and `stopped` says why a run ended before
   * its last test. Changes nothing of the app's data.
   * @param {object} ctx the data gate's ctx of whoever runs them
   * @param {{ slug: string, only?: string | null, tests?: object[] | null }} how
   */
  async function run(caller, { slug, only = null, tests: given = null }) {
    const started = now();
    // Who runs them, the rules a save runs and the scripts a screen runs, read once for the run (operationMemo.js): its
    // tests change records, never the app or who may do what.
    const ctx = withMemo(caller);
    const loaded = await apps.get(slug, { version: "draft", botNames: false, running: true }, ctx.options);
    let tests = given ?? (Array.isArray(loaded.definition?.tests) ? loaded.definition.tests : []);
    if (only !== null) {
      tests = tests.filter((test) => testKey(test.name) === testKey(only));
      if (!tests.length) {
        const names = (loaded.definition?.tests ?? []).map((test) => `"${test.name}"`).join(", ");
        throw new GateError(404, `This app has no test "${only}". Its tests: ${names || "none"}.`, { code: "apps_test_not_found" });
      }
    }
    const done = (results, stopped = null) => {
      const ok = results.filter((entry) => entry.ok).length;
      return {
        passed: results.length === tests.length && ok === tests.length,
        total: tests.length,
        ran: results.length,
        results,
        line: `Tests: ${ok} of ${tests.length} pass`,
        ...(stopped ? { stopped } : {})
      };
    };
    if (!tests.length) return done([]);
    if (!loaded.version?.draft) throw new GateError(409, "This app has no draft to test: save one with app_save_draft first.", { code: "apps_draft_missing" });
    // A test that doesn't hold to the save check (a screen it names has since gone) fails in words, never crashes the run.
    const shape = [];
    checkAppTests({ ...loaded.definition, tests }, { report: (path, message) => shape.push(`${path} ${message}`) });
    const live = loaded.tables.filter((table) => !table.obsolete);
    // The draft as each step tries it, read once for the run: its tests change records, never the app.
    const prepared = await trial.prepare(ctx, loaded);
    const copy = practices.forTest(loaded.tables, ctx.options);
    const results = [];
    let stopped = null;
    try {
      for (const [index, test] of tests.entries()) {
        if (now() - started > RUN_MS) {
          stopped = `Stopped after ${RUN_MS / 1000} seconds: ${results.length} of ${tests.length} tests ran, and the rest didn't.`;
          break;
        }
        if (index) await copy.empty();
        const bad = shape.find((problem) => problem.startsWith(`tests[${tests.indexOf(test)}]`));
        const deadline = started + RUN_MS;
        const one = () => runOne(ctx, { slug, home: loaded.definition.home, tables: live, test, copy, deadline, prepared });
        results.push(bad ? { name: test.name, ok: false, why: `Test "${test.name}" isn't a sound test: ${bad}` } : await onDay(test.today, one));
      }
    } finally {
      await copy.drop();
    }
    const ran = results.length;
    for (const test of tests.slice(ran)) {
      results.push({ name: test.name, ok: false, why: `Test "${test.name}" didn't run: the app's tests ran out of their ${RUN_MS / 1000} seconds.` });
    }
    return { ...done(results, stopped), ran };
  }

  /** The first test that failed, in its own words, or null. */
  const failureOf = (outcome) => outcome.results.find((entry) => !entry.ok)?.why ?? null;

  /**
   * Before Publish (D-175): the draft's tests must all pass, else it is refused, naming the first that fails. A draft with
   * none, or an app with no draft, passes here (publishing says what's wrong with the draft itself).
   */
  async function mustPass(ctx, slug) {
    const loaded = await apps.get(slug, { version: "draft", botNames: false, running: true }, ctx.options);
    if (!loaded.version?.draft || !loaded.definition?.tests?.length) return;
    const outcome = await run(ctx, { slug });
    if (outcome.passed) return;
    const failing = outcome.results.find((entry) => !entry.ok);
    throw new GateError(409, `Not published: ${failureOf(outcome)} ${outcome.line}. Ask the Builder to fix the app or the test, then publish again.`, {
      code: "apps_tests_failing",
      params: { test: failing.name, step: failing.step ?? null, why: failing.why, line: outcome.line }
    });
  }

  return Object.freeze({
    run,
    mustPass,
    failureOf
  });
}

export { TEST_MS, RUN_MS };
