import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { findSkill, pickable } from "../../packages/bots/src/server/skills.js";
import { APP } from "../support/skillFiles.mjs";

// Which of Mercbot's skills the "/" picker offers is each skill file's head line `pickable: yes|no`: anything else
// there reads as no, so a typo would quietly make a skill background. These checks read the files themselves.
const SKILLS = path.join(APP, "packages/bots/skills");
const files = readdirSync(SKILLS).filter((name) => name.endsWith(".md")).sort();
const headOf = (name) => readFileSync(path.join(SKILLS, name), "utf8").split(/^---$/mu)[0];

test("every skill file's head says pickable: yes or pickable: no, exactly", () => {
  const said = files.map((name) => [name, /^pickable:(.*)$/mu.exec(headOf(name))?.[1] ?? null]);
  assert.deepEqual(said.filter(([, value]) => value !== " yes" && value !== " no"), []);
});

test("the background skills, never offered in the picker, are exactly these eight", () => {
  const offered = new Set(pickable().map((skill) => skill.id));
  const background = files.map((name) => `b-${path.basename(name, ".md")}`).filter((id) => !offered.has(id));
  assert.deepEqual(background, [
    "b-building-apps", "b-chats-with-others", "b-meetings", "b-pages", "b-research-first", "b-routines", "b-shared-tables", "b-views"
  ]);
  for (const id of background) assert.equal(findSkill(id).pickable, false, id);
});
