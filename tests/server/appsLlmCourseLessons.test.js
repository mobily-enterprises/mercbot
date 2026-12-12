import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Make your own LLM's fourteen lesson screens (Learn to program), walked against the course's own list of lessons
// (llm_lessons' LESSONS): each screen is its lesson, its first chip says which of the 14 it is and its unit, and its last
// button opens the next lesson by its key (llm_open), the fourteenth going on to give the model a book (llm_mine).
const template = __testables.TEMPLATES.find((entry) => entry.key === "learn_to_program");
const code = (key) => template.scripts.find((entry) => entry.key === key).code;
const LESSONS = JSON.parse(/^const LESSONS = (.*);$/mu.exec(code("llm_lessons"))[1]);
const screens = template.definition.screens;
/** The parts of a screen, rows' contents too, in order. */
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content)]);

test("the course has fourteen lessons, a screen each, titled as the course lists them", () => {
  assert.deepEqual(LESSONS.map((lesson) => lesson.key), Array.from({ length: 14 }, (_, index) => `l${String(index + 1).padStart(2, "0")}`));
  assert.deepEqual(LESSONS.map((lesson) => screens[lesson.key]?.title), LESSONS.map((lesson) => lesson.title));
});

test("each lesson's chip says which of the 14 it is and its unit", () => {
  const chips = LESSONS.map((lesson) => partsIn(screens[lesson.key].content).find((part) => part.type === "chip").value);
  assert.deepEqual(chips, LESSONS.map((lesson, index) => `Lesson ${index + 1} of 14 · ${lesson.unit}`));
});

test("each lesson's last button opens the next lesson, and the last gives the model a book", () => {
  const last = LESSONS.map((lesson) => partsIn(screens[lesson.key].content).filter((part) => part.type === "button").at(-1));
  assert.deepEqual(last.map((button) => [button.label, button.do]), [
    ...LESSONS.slice(1).map((next) => [`Next: ${next.title}`, [{ runScript: { script: "llm_open", input: { lesson: next.key } } }]]),
    ["Give your model a book", [{ runScript: { script: "llm_mine", input: {} } }]]
  ]);
});

test("every lesson a screen opens has its starting code in llm_open, in both languages", () => {
  const starters = JSON.parse(/^const STARTERS = (.*);$/mu.exec(code("llm_open"))[1]);
  assert.deepEqual(Object.entries(starters).map(([key, languages]) => [key, Object.keys(languages)]), LESSONS.map((lesson) => [lesson.key, ["Python", "JavaScript"]]));
});
