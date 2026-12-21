import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BUNDLED_TEMPLATES } from "../../packages/apps/src/server/templates.js";
import { TEMPLATE_AUDIENCES } from "../../src/components/apps/templateFilter.js";

// The ready-made apps help page (help/apps-templates.md, "Browse the ready-made apps") says how many ready-made apps Get
// BotApps has and how many each kind-of-use chip keeps (D-141). Its numbers are the catalogue's: the templates that ship with Mercbot
// (packages/apps/templates, templates.js) and the kinds of use each serves, as the chip filters them (templateFilter.js).
const page = readFileSync(new URL("../../help/apps-templates.md", import.meta.url), "utf8");

test("the ready-made apps page says how many ready-made apps the catalogue has", () => {
  const [, said] = /There are (\d+) ready-made apps\./u.exec(page) || [];
  assert.equal(Number(said), BUNDLED_TEMPLATES.length);
});

test("the ready-made apps page says how many ready-made apps each kind-of-use chip keeps", () => {
  const said = Object.fromEntries(TEMPLATE_AUDIENCES.map(({ label }) => [label, Number(new RegExp(`\\*\\*${label}\\*\\* \\((\\d+)\\)`, "u").exec(page)?.[1])]));
  const counted = Object.fromEntries(TEMPLATE_AUDIENCES.map(({ key, label }) => [
    label, BUNDLED_TEMPLATES.filter((template) => (template.audiences || []).includes(key)).length
  ]));
  assert.deepEqual(said, counted);
});
