import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The Publishing desk (D-198, D-200): its rule and the scripts its screens and its bot call each pass their own tests in
// the sandbox, as saving runs them, and the scripts the app's bot may call are its tools.
const desk = () => __testables.TEMPLATES.find((template) => template.key === "content_calendar");
const shape = (key, label, fields) => ({
  id: `t_${key}`,
  key,
  label,
  obsolete: false,
  fields: fields.map((field) => ({
    id: `f_${key}_${field.key}`,
    key: field.key,
    label: field.label || field.key,
    type: field.type,
    options: { required: field.required, target: field.target && `t_${field.target}`, ...(field.formula ? { formula: field.formula } : {}), ...(field.rollup ? { rollup: field.rollup } : {}) },
    obsolete: false
  }))
});
const tables = () => [
  ...desk().tables.map((table) => shape(table.key, table.label, table.fields)),
  shape("graphics", CATALOG.get("graphics").label, CATALOG.get("graphics").fields)
];

test("each of the Publishing desk's scripts passes its own tests", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const failed = [];
  for (const script of desk().scripts) {
    for (const result of await runTests(script, tables())) if (!result.passed) failed.push([script.key, result.name, result.error ?? result.actual ?? result]);
  }
  assert.deepEqual(failed, []);
});

test("the app's bot may call what's due, each channel's week, how publishing went and a week's newsletter; only the last two write", () => {
  const tools = Object.fromEntries(desk().scripts.filter((script) => script.settings.tool).map((script) => [script.key, Boolean(script.settings.tool.writes)]));
  assert.deepEqual(tools, { channel_week: false, due_now: false, publish_result: true, newsletter_roundup: true });
});

// Copy to a channel's dialog (its app test presses Copy with no channel picked, and is asked for one): it asks which
// channel and when, and copies with both, an empty time keeping the post's own (copy_post's tests).
test("Copy to a channel's dialog asks which channel and when, and copies with both", () => {
  const dialogs = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      if (node.type === "dialog" && node.key === "copy") dialogs.push(node);
      Object.values(node).forEach(walk);
    }
  };
  walk(desk().definition.screens.post);
  assert.equal(dialogs.length, 1);
  const [form] = dialogs[0].content;
  assert.deepEqual(form.fields, [
    { field: "channel", hint: "It's copied there as a draft, to fit it" },
    { field: "ideal_at", label: "Ideal time", hint: "Empty keeps this post's time" }
  ]);
  const copy = form.buttons.find((button) => button.label === "Copy");
  assert.deepEqual(copy.do[0], { runScript: { script: "copy_post", input: { post: "=params.id", channel: "=form.channel", ideal_at: "=form.ideal_at" } } });
});

// A post's time is kept in UTC; its day is the one it falls on in the home's time zone (homeDay, D-166 amended). Perth
// is UTC+8 all year: 20:30 UTC on 1 Dec is 2 Dec there, and 18:00 UTC on 2 Dec is already 3 Dec.
test("a post's day is the day its time falls on in the home's time zone: the day it went out, and whether it's due", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const codeOf = (key) => desk().scripts.find((script) => script.key === key).code;
  const inPerth = (key, input, call) => pool.run({
    code: codeOf(key), input, cpuMs: 1000, memory: 32 * 1024 * 1024, wallMs: 5000,
    host: { records: { get: true, list: true } }, call, today: "2026-12-02", timeZone: "Australia/Perth"
  });
  const posted = await inPerth("publishing_post_checks", { record: { title: "Out", text: "Out", status: "Posted", posted_at: "2026-12-01T20:30:00.000Z" } });
  assert.equal(posted.value.set.posted_on, "2026-12-02");
  const tonight = { id: "1", title: "Tonight", status: "Queued", ideal_at: "2026-12-02T18:00:00.000Z", channel: "5" };
  const due = await inPerth("due_now", {}, async (group, name, [table]) => (table === "publishing_posts" ? [tonight] : []));
  assert.deepEqual(due.value, [], "its time is tomorrow in Perth");
});
