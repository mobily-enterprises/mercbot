import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { choiceValue } from "../../packages/apps/src/shared/choiceLooks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// The values a template's words tell its bot to write into a table it keeps. The data gate takes a choice only as the
// table spells it (validate.js: "must be one of: Logged, Check."), so a choice named in other words is refused and the
// bot has to try again; and a field the table keeps unique holds only while the bot fills it as the app that shares the
// table does.

/** What a template tells its bot to follow: its job and every skill. */
const wordsOf = (template) => [template.instructions, ...template.skills.map((skill) => skill.instructions)].join("\n");

/** A shared table's definition (D-130), as a template's own table is written. */
const catalogTable = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));

/** Every choice field of the tables a template keeps, its own and the shared ones it names (the general bot keeps none). */
const choiceFieldsOf = (template) =>
  (template.tables || []).flatMap((entry) => {
    const table = typeof entry === "string" ? catalogTable(entry) : entry;
    // A choice with a look (D-334) is named by its words.
    return table.fields.filter((field) => field.type === "choice").map((field) => ({ table: table.key, field: { ...field, choices: field.choices.map(choiceValue) } }));
  });

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * The choices a template's words name in other letters than the table's: in a list in brackets made only of one field's
 * choices ("status (logged or check)"), and right after the field's name ("with status draft", "set its status
 * to not renewing"). Each as "<table>.<field>: <as written> → <as the table spells it>".
 */
function misspelledChoices(template) {
  const words = wordsOf(template);
  const lists = [...words.matchAll(/\(([^()]*)\)/gu)].map((match) => match[1]);
  return choiceFieldsOf(template).flatMap(({ table, field }) => {
    // The longest choice first, so "Bright, no sun" is one choice and not "Bright" then "no sun".
    const choice = [...field.choices].sort((a, b) => b.length - a.length).map(escaped).join("|");
    const list = new RegExp(`^\\s*(?:${choice})(?:(?:\\s*,\\s*(?:or\\s+|and\\s+)?|\\s+or\\s+|\\s+and\\s+)(?:${choice}))+\\s*$`, "iu");
    const names = [...new Set([field.key.replaceAll("_", " "), field.key, field.label].filter(Boolean))].map(escaped).join("|");
    // The name as the field's (after its, the, with or a comma), so "do it every month" isn't the field Every's Month.
    const named = new RegExp(`(?:\\b(?:its|the|with)|,)\\s+(?:${names})\\s+(?:to\\s+)?"?(${choice})(?![\\w-])`, "giu");
    const written = [
      ...lists.filter((text) => list.test(text)).flatMap((text) => text.match(new RegExp(choice, "giu"))),
      ...[...words.matchAll(named)].map((match) => match[1])
    ];
    return written
      .filter((value) => !field.choices.includes(value))
      .map((value) => `${table}.${field.key}: ${value} → ${field.choices.find((entry) => entry.toLowerCase() === value.toLowerCase())}`);
  });
}

test("every bot template names its tables' choices exactly as the tables spell them", () => {
  const problems = [...LIBRARY.values()].flatMap((template) => misspelledChoices(template).map((problem) => `${template.slug}: ${problem}`));
  assert.deepEqual(problems, []);
});

test("Streak fills a tick's Habit and day as the Habit tracker app's one_tick_a_day rule does", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const tick = { action: "create", record: { habit: "1", day: "2026-11-29" }, actor: { type: "person", id: "2", name: "Pat" } };
  const { value } = await runTemplateScript(pool, "habits", "one_tick_a_day", {
    today: "2026-11-29",
    input: tick,
    records: { habits: [{ name: "Walk", active: true }], habit_checks: [] }
  });
  const told = /\(habit_day\) as "([^"]+)"/u.exec(wordsOf(LIBRARY.get("habit-tracker")))?.[1];
  assert.equal(told?.replace("<the habit's id>", "1").replace("<the day>", "2026-11-29"), value.set.habit_day);
});
