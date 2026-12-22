import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { LIBRARY } from "./templates.js";

// The Builder's ready-made templates tools (D-35, D-130, D-162, D-169): finding and installing them, keeping the home's
// apps up to date with them (comparing first, then updating as a draft), and moving an app's records along by hand.

// template_compare's answer (D-162): each changed part's two versions cut to what a turn can read (app_get has the
// rest), and what the Builder does with it.
const PART_CHARS = 3000;
function comparedForBuilder(compared) {
  const cut = (value) => {
    const text = JSON.stringify(value ?? null);
    return text.length > PART_CHARS ? { cut: true, start: text.slice(0, PART_CHARS) } : value;
  };
  const shown = (changes) => ({
    ...changes,
    changed: changes.changed.map((part) => ({ key: part.key, yours: cut(part.yours), template: cut(part.template) }))
  });
  return {
    ...compared,
    screens: shown(compared.screens),
    scripts: shown(compared.scripts),
    note:
      "Nothing has changed. Explain to the person, in plain words, what bringing the app up to its template would do: " +
      "what's new, what changes and how, and which of their own changes (in 'yours') would need carrying over or would " +
      "go. Then ask whether to apply it, saying that applying it is AI work, counted in Spending; only on their yes, " +
      "template_update, then carry their changes over.",
    dataNote:
      "data says what happens to the app's records: emptyFields are new fields its existing records will have empty " +
      "(with how many records; filledBy names the upgrade that fills one), unusedTables are tables it uses now that the " +
      "new version doesn't, with records that stay there as they are (movedBy names the upgrade that copies them), and " +
      "upgrades are what template_update runs on the records, each once. Tell the person, in plain words, what happens " +
      "to their records before anything is applied."
  };
}

// A step of the two kinds an upgrade has (D-169), for app_data_upgrade: the same shape as a template's upgrades.
const fillStep = z.object({
  table: z.string().min(1).max(64),
  field: z.string().min(1).max(64).describe("The field set where it's empty"),
  value: z.any().optional().describe("A constant, as the field takes it"),
  from: z.union([z.string().max(64), z.array(z.string().max(64)).min(2).max(3)]).optional()
    .describe("Or another field of the same record to take its value from; or 2 or 3 of its fields, joined by \":\" into a unique text field where no other record shares the result"),
  by: z.string().max(64).optional().describe("For a link filled from a field of words: the linked table's field whose words match them (case aside), e.g. \"title\""),
  daysBefore: z.string().max(64).optional().describe("For a date filled from another date (from): a number field of the record, the whole days before it, e.g. \"notice_days\""),
  where: z.string().max(2000).optional().describe("Only the records this formula over the table's fields keeps, e.g. \"=status == 'Open'\"")
}).strict();
const copyStep = z.object({
  from: z.string().min(1).max(64).describe("The table copied from"),
  where: z.string().max(2000).optional().describe("Only its records this formula keeps"),
  to: z.string().min(1).max(64).describe("The table each record is made in"),
  values: z.record(z.string(), z.any()).describe("By the new record's field: a field name of the record copied, \"id\" (a link to it), or { \"value\": a constant }"),
  markSource: z.record(z.string(), z.any()).optional().describe("Constants set on each record copied, e.g. { \"moved\": true }")
}).strict();
const upgradeStep = z.union([z.object({ fill: fillStep }).strict(), z.object({ copy: copyStep }).strict()]);

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const TEMPLATE_LIST_INPUT = z.object({
  audience: z.enum(["corporate", "business", "family", "personal"]).optional().describe("Corporate, small business, family or personal use"),
  search: z.string().max(80).optional().describe("Words a template's name, purpose or tables should have")
});
const TEMPLATE_INSTALL_INPUT = z.object({
  key: z.string().min(1).max(40),
  sample: z.boolean().optional(),
  again: z.boolean().optional().describe("Another copy of a template the home has an app from already (\"<name> copy 2\"): only when the person asks for a second one, after saying so"),
  fresh: z.boolean().optional().describe("With again: the copy starts with its own things instead of sharing the first app's; ask the person which, it can't be changed later")
});
const TEMPLATE_CHECK_INPUT = z.object({});
const TEMPLATE_COMPARE_INPUT = z.object({ app: z.string().min(1).max(64) });
const TEMPLATE_UPDATE_INPUT = z.object({ app: z.string().min(1).max(64) });
const APP_DATA_UPGRADE_INPUT = z.object({
  app: z.string().min(1).max(64).describe("The app's slug: its own tables are the ones changed"),
  steps: z.array(upgradeStep).min(1).max(5),
  dry_run: z.boolean().optional().describe("Run them and undo them, answering the counts: nothing changes")
});

/** "A", "A and B", or "A, B and C". */
const inWords = (names) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * The Builder's template tools, given what the Builder's tools share (builderTools.js).
 * @param {object} shared
 * @param {import("@local/apps/server/types").Apps} shared.apps
 * @param {import("./types.js").CallOptions} shared.call the turn's call options
 * @param {() => Promise<object>} shared.ctx the data gate's context for this bot
 * @param {import("./types.js").ToolFailure} shared.failed
 * @param {object[]} shared.after the messages the reply adds after its text (draft cards)
 */
export function buildBuilderTemplateTools({ apps, call, ctx, failed, after }) {
  /**
   * The ready-made templates, short: by kind of use (audience) and words searched for, each its key, name, purpose, kinds
   * of use, what it needs switched on (D-141) and the library bots it comes with, by name (D-148, D-297), so 60 of them stay a
   * short answer.
   */
  async function templateList({ audience, search } = {}) {
    const words = String(search || "").toLowerCase().split(/\s+/u).filter(Boolean);
    const templates = apps.templateSummaries()
      .filter((entry) => !audience || entry.audiences.includes(audience))
      .filter((entry) => words.every((word) => `${entry.name} ${entry.description} ${entry.tables.join(" ")}`.toLowerCase().includes(word)))
      .map(({ key, name, description, audiences, needs, bots }) => {
        const comesWith = inWords(bots.map((bot) => LIBRARY.get(bot)?.name ?? bot));
        return { key, name, description, audiences, ...(needs ? { needs } : {}), ...(comesWith ? { comesWith } : {}) };
      });
    return { templates };
  }
  async function templateInstall({ key, sample, again, fresh }) {
    try {
      const settings = { sample: sample === true, again: again === true, fresh: fresh === true };
      const { app, errors } = await apps.installTemplate(await ctx(), key, settings);
      if (!errors.length) {
        after.push({ kind: "app_draft", role: "bot", body: { slug: app.slug, name: app.name, summary: `From the ready-made app ${app.name}` } });
      }
      // What the template needs an owner or admin to switch on (Canary: Gmail and AI), for the bot to say.
      const needs = apps.templateSummaries().find((entry) => entry.key === key)?.needs;
      return { status: errors.length ? "installed; the draft needs fixing" : "draft saved", slug: app.slug, errors, ...(needs ? { needs } : {}) };
    } catch (error) {
      return failed(error);
    }
  }
  // Apps made from templates, kept up to date with them (D-130): which have an update, and one brought up to date as a
  // draft the person previews and publishes, with the screens it had, to carry the person's own changes over.
  async function templateCheck() {
    try {
      return { apps: await apps.templateStatus(call) };
    } catch (error) {
      return failed(error);
    }
  }
  async function templateCompare({ app: slug }) {
    try {
      return comparedForBuilder(await apps.compareWithTemplate(call, slug));
    } catch (error) {
      return failed(error);
    }
  }
  async function templateUpdate({ app: slug }) {
    try {
      const { app, errors, previous, upgrades, tests, rulesLeftOut = [] } = await apps.updateFromTemplate(await ctx(), slug);
      if (!errors.length) {
        after.push({ kind: "app_draft", role: "bot", body: { slug: app.slug, name: app.name, summary: `Updated from the ready-made app ${app.name}` } });
      }
      const failing = tests && !tests.passed;
      return {
        status: errors.length ? "updated; the draft needs fixing" : failing ? "updated; its tests fail" : "draft saved",
        slug: app.slug,
        errors,
        // The new version's own tests (D-175): the draft is saved either way, and can't be published while one fails.
        ...(tests?.total ? { tests: { line: tests.line, ...(failing ? { failure: apps.appTests.failureOf(tests) } : {}) } } : {}),
        previousScreens: previous,
        // What each upgrade it ran did to the records (D-169), each once and never again.
        upgrades,
        // The table rules it left out, as this home's records don't keep them (D-169's amendment of 2026-12-22), in words.
        ...(rulesLeftOut.length ? { rulesLeftOut } : {}),
        note:
          "The draft is now the template's latest version. Compare it with previousScreens: anything the person changed " +
          "themselves (a field, a screen, a column, wording) is carried over into the draft with app_get and app_save_draft, " +
          "then tell the person what changed, what upgrades did to their records (their counts), any rulesLeftOut in its words, and that it's live once they publish. " +
          "If tests failed, fix the draft (or the test with app_test_save) until app_test_run passes: it can't be published while one fails."
      };
    } catch (error) {
      if (error?.code !== "apps_template_upgrade_failed") return failed(error);
      // Its upgrades couldn't bring the records along (D-169): nothing changed, the app isn't a fork for it, and the
      // Builder carries on by hand.
      const { upgrade, note, step, what, why, done } = error.params;
      return {
        status: "nothing changed: an upgrade failed",
        error: error.message,
        failed: { upgrade, note, step, what, why, stepsBefore: done },
        next:
          "Nothing changed: the app, its screens and its records are as they were. A failed update never makes an app a " +
          "fork: one that followed its template still does, and Has updates still offers it Update. Tell the person, in " +
          "plain words, what failed and why. Then, on their yes, bring it up by hand: app_data_upgrade with the steps that fit this home's " +
          "records (dry_run first, telling them its counts, then again without it), and template_update once the records " +
          "no longer stop it; or, if they'd rather, leave those records where they are and say so."
      };
    }
  }
  /**
   * The upgrades' two kinds of step on an app's own records (D-169), for a fork the Builder merges by hand: all or
   * nothing, as the person, an owner or admin; a dry run answers the counts and changes nothing.
   */
  async function appDataUpgrade({ app: slug, steps, dry_run: dryRun }) {
    try {
      const done = await apps.upgradeAppData(await ctx(), slug, steps, { dryRun: dryRun === true });
      return {
        status: done.dryRun ? "dry run: nothing changed" : "done",
        ...done,
        note: done.dryRun
          ? "Nothing changed. Tell the person what these steps would do, by their counts, and run them again without dry_run only on their yes."
          : "Done, all of it. Tell the person what changed, by the counts."
      };
    } catch (error) {
      return failed(error);
    }
  }

  return {
    templateList: createTool(
      Object.freeze({
        id: "template_list",
        description:
          "Find ready-made app templates (about 60: invoices, quotes, helpdesk, shopping list, chores, budget…) by kind of use and words; prefer installing one when it fits what the person asks for.",
        inputSchema: TEMPLATE_LIST_INPUT,
        execute: (input, options) => templateList(input, options)
      })
    ),
    templateInstall: createTool(
      Object.freeze({
        id: "template_install",
        description:
          "Install a ready-made app as a draft: its tables are reused when this home already has them (only missing fields are added) or made new. Optionally add its sample records. Then adapt it with app_get and app_save_draft; the person previews and publishes.",
        inputSchema: TEMPLATE_INSTALL_INPUT,
        execute: (input, options) => templateInstall(input, options)
      })
    ),
    templateCheck: createTool(
      Object.freeze({
        id: "template_check",
        description:
          "Check this home's apps made from ready-made templates: for each, its template and whether an update is ready (the " +
          "template has improved since), it's up to date, or you can't tell (an older app, matched by its name: confirm with the person). " +
          "An app that follows its template (not a fork) needs no AI: an owner or admin takes its update with Has updates! in " +
          "BotApp Center. A fork (its screens or scripts changed) is merged by you: template_compare first, then template_update when the person says so.",
        inputSchema: TEMPLATE_CHECK_INPUT,
        execute: (input, options) => templateCheck(input, options)
      })
    ),
    templateCompare: createTool(
      Object.freeze({
        id: "template_compare",
        description:
          "See what bringing an app up to its template's latest version would change, changing nothing: the screens and " +
          "scripts it adds, removes or changes (each changed one as the app has it, 'yours', and as the template has it), and " +
          "the tables and fields it would add; and data, what happens to the app's records: new fields left empty, tables " +
          "left behind with their records, and the upgrades that will move them. Use it first whenever the person asks about " +
          "an app's template update, and explain the differences, and what happens to their records, before anything is applied.",
        inputSchema: TEMPLATE_COMPARE_INPUT,
        execute: (input, options) => templateCompare(input, options)
      })
    ),
    templateUpdate: createTool(
      Object.freeze({
        id: "template_update",
        description:
          "Only after template_compare and the person's yes, since it is AI work, counted in Spending. " +
          "Bring an app made from a template up to the template's latest version, as a draft: tables gain what it needs (nothing " +
          "removed), the template's upgrades the app hasn't run move its records, each once, and the draft takes the template's " +
          "screens; the live app is unchanged until the person publishes. All or nothing: when an upgrade fails, nothing " +
          "changes and the answer says what failed and what to do next. Then carry over anything the person had changed " +
          "themselves, from previousScreens, with app_get and app_save_draft.",
        inputSchema: TEMPLATE_UPDATE_INPUT,
        execute: (input, options) => templateUpdate(input, options)
      })
    ),
    appDataUpgrade: createTool(
      Object.freeze({
        id: "app_data_upgrade",
        description:
          "Move an app's records when merging its template's update by hand, or when a template update's upgrade failed: " +
          "steps of two kinds, run in order, all or nothing. fill sets a field where it's empty, to a value or from another " +
          "field of the same record; copy makes one record in a table for each record of another (at most 10,000 a step), " +
          "its values by field (a field name of the record copied, \"id\" for a link to it, or { value }), a link to a record " +
          "an earlier copy copied going to its copy, and markSource marking those copied. Always dry_run first and tell the " +
          "person the counts; run it for real only on their yes. Only for an owner's or admin's request.",
        inputSchema: APP_DATA_UPGRADE_INPUT,
        execute: (input, options) => appDataUpgrade(input, options)
      })
    )
  };
}
