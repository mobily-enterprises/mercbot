import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { SCRIPT_GUIDE } from "../../packages/bots/src/server/scriptWriter.js";
import { field } from "../support/appFields.mjs";
import { APP } from "../support/skillFiles.mjs";

// A rule may run as a record is put away (D-301): its settings.on lists markObsolete, and it gets record and previous
// both the record as it is; its refusal keeps the record, and what it sets is ignored. What the Builder reads says so,
// and the app guide says when such a rule runs in words that fit a put-away, which saves nothing.
const SKILL = readFileSync(path.join(APP, "packages/bots/skills/building-apps.md"), "utf8");

test("the Builder's skill says a rule listing markObsolete runs as a record is put away, and what it gets and may do", () => {
  const rule = SKILL.split("\n").find((line) => line.startsWith("- rule: "));
  assert.ok(rule.includes(
    '"on" may add "markObsolete" to run it as a record is put away too: then record and previous are both the record as it is, a refusal keeps the record, and what it sets is ignored.'
  ), rule);
});

test("the script writer is told a rule's action may be markObsolete, with the record as it is", () => {
  assert.ok(SCRIPT_GUIDE.includes(
    '- rule (before a record is saved, or put away when its settings.on lists markObsolete; input { action: "create" | "update" | "markObsolete", record, previous, actor:'
  ), "script guide: a rule's actions");
  assert.ok(SCRIPT_GUIDE.includes("on markObsolete, record and previous are both the record as it is and a set is ignored"), "script guide: a put-away's input");
});

const tables = [{ id: "t_items", key: "claim_items", label: "Claim items", obsolete: false, fields: [field("f_name", "name", "text")] }];
const guideLines = (on) => appGuide({
  name: "Expenses",
  definition: { home: "items", screens: { items: { content: [] } } },
  tables,
  scripts: [{ key: "settled", kind: "rule", summary: "Keeps a decided claim's items.", settings: { table: "t_items", on } }]
}).split("\n");

test("the app guide says a rule on create, update and markObsolete runs before those records are saved or one is put away", () => {
  assert.ok(guideLines(["create", "update", "markObsolete"]).includes(
    "- settled (rule, before create and update of claim_items records are saved, and before a claim_items record is put away): Keeps a decided claim's items."
  ), guideLines(["create", "update", "markObsolete"]).join("\n"));
});

test("the app guide says a rule on markObsolete alone runs before a record is put away", () => {
  assert.ok(guideLines(["markObsolete"]).includes("- settled (rule, before a claim_items record is put away): Keeps a decided claim's items."), guideLines(["markObsolete"]).join("\n"));
});
