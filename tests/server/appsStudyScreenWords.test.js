import assert from "node:assert/strict";
import test from "node:test";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { runFunction } from "../../packages/apps/src/shared/sandbox.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What Study's screens say of a course, a unit's lessons and a lesson, worked out by their own formulas from the records
// a person has: how long a course's writing has left, a course finished, a lesson's row in its unit, and when a lesson
// with no quiz offers "I've learnt this". The formulas run as a page runs them, Study's time_left function in QuickJS as
// a live app's do (scripts.js), today fixed as an app's test fixes it (useDaySource: now() is its noon).
const study = __testables.TEMPLATES.find((template) => template.key === "study");
const { definition } = study;
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (screen, found) => partsIn(definition.screens[screen].content).find(found);

const quickjs = await newQuickJSWASMModuleFromVariant(variant);
const timeLeft = study.scripts.find((script) => script.key === "time_left");
const functions = withNamedFormulas(definition.formulas, {
  id: "study-functions",
  list: [{ name: "time_left", arity: timeLeft.settings.params.length, call: (...args) => runFunction(quickjs, timeLeft.code, args) }]
});
/** A formula of Study's, worked out with `scope` (row, data, params) as its page does. */
const said = (formula, scope) => evaluateFormula(Object.fromEntries(Object.keys(scope).map((name) => [name, "map"])), formula, scope, functions);

const coursePage = () => partOf("course", (part) => part.type === "record");

test("Study's course still being written says about how long its lessons have left, from how long the written ones took", (context) => {
  useDaySource(() => "2026-11-28");
  context.after(() => useDaySource(() => null));
  const writing = coursePage().notices.find((notice) => notice.title === "Step 2 of 2");
  // 2 of its 6 lessons written in the 2 minutes since writing started (now() is noon): a minute each, 4 to go.
  const row = { status: "Writing", to_write: 6, lessons: 6, written: 2, writing_started: "2026-11-28T11:58:00.000Z" };
  assert.equal(said(writing.text, { row }), "Writing your lessons: 2 of 6 written. About 4 minutes left");
});

test("Study's course with every lesson done says the whole course is finished, and not before", () => {
  const finished = coursePage().notices.find((notice) => notice.title === "You finished the whole course");
  const lessons = [{ id: "11", unit: "1", title: "Water", status: "New" }, { id: "12", unit: "1", title: "Light", status: "New" }];
  const shown = (data) => said(finished.showIf, { row: { status: "Ready" }, data });
  assert.deepEqual(
    [shown({ lessons, done: [{ count: 2 }] }), shown({ lessons, done: [{ count: 1 }] }), shown({ lessons: [], done: [] })],
    [true, false, false]
  );
  assert.equal(finished.text, "Take any quiz again, or change the course to learn more.");
});

test("Study's course tile says Every lesson done once the person has done each lesson, else the next lesson to do", () => {
  const { focus } = coursePage();
  const units = [{ id: "1", title: "Seeds", position: 1 }];
  const lessons = [{ id: "11", unit: "1", title: "Water", status: "New" }, { id: "12", unit: "1", title: "Light", status: "New" }];
  const tile = (mine) => [said(focus.value, { row: {}, data: { units, lessons, mine } }), said(focus.label, { row: {}, data: { units, lessons, mine } })];
  assert.deepEqual(tile([{ lesson: "11", done: true }, { lesson: "12", done: true }]), ["Every lesson done", "Your course"]);
  assert.deepEqual(tile([{ lesson: "11", done: true }]), ["Light", "Carry on where you left off"]);
});

test("Study's course tile names the next lesson to do on a course of 4 units and 16 lessons", () => {
  const { focus } = coursePage();
  const units = [1, 2, 3, 4].map((position) => ({ id: String(position), title: `Unit ${position}`, position }));
  const lessons = units.flatMap((unit) => [1, 2, 3, 4].map((step) => ({ id: `${unit.id}${step}`, unit: unit.id, title: `Lesson ${unit.id}.${step}`, status: "New" })));
  const data = { units, lessons, mine: [{ lesson: "11", done: true }] };
  assert.deepEqual(
    [said(focus.value, { row: {}, data }), said(focus.label, { row: {}, data }), said(focus.tone, { row: {}, data })],
    ["Lesson 1.2", "Carry on where you left off", "primary"]
  );
});

test("Study's course tile takes the next lesson from the first unit, in the units' order, that has one left", () => {
  const { focus } = coursePage();
  // Units in their order (Roots, then Leaves) and lessons in theirs (Leaves' first): Roots' lesson left is the next one.
  const units = [{ id: "2", title: "Roots", position: 1 }, { id: "1", title: "Leaves", position: 2 }];
  const lessons = [
    { id: "11", unit: "1", title: "Veins", status: "New" },
    { id: "21", unit: "2", title: "Soil", status: "New" },
    { id: "22", unit: "2", title: "Water", status: "New" }
  ];
  assert.equal(said(focus.value, { row: {}, data: { units, lessons, mine: [{ lesson: "21", done: true }] } }), "Water");
});

test("Study's unit lists each lesson as being written, new or done, with how many of its questions the person got right", () => {
  const list = partOf("unit", (part) => part.type === "list" && String(part.supporting || "").includes("lesson_state"));
  const line = (row, mine) => said(list.supporting, { row, data: { mine } });
  assert.deepEqual([
    line({ id: "11", status: "New", questions: 2 }, [{ lesson: "11", done: true, stars: 1 }]),
    line({ id: "12", status: "New", questions: 2 }, [{ lesson: "11", done: true, stars: 1 }]),
    line({ id: "13", status: "New", questions: 0 }, []),
    line({ id: "14", status: "Writing", questions: 0 }, [])
  ], ["Done · 1 of 2 right", "New · 0 of 2 right", "New", "Being written"]);
});

test("Study's lesson offers I've learnt this only on a new lesson with no quiz the person hasn't done", () => {
  const learnt = partOf("lesson", (part) => part.type === "button" && part.label === "I've learnt this");
  const offered = (lesson, mine) => said(learnt.showIf, { data: { lesson, mine }, params: { id: "11" } });
  assert.deepEqual([
    offered({ status: "New", questions: 0 }, []),
    offered({ status: "New", questions: 0 }, [{ lesson: "11", done: false }]),
    offered({ status: "New", questions: 0 }, [{ lesson: "11", done: true }]),
    offered({ status: "New", questions: 2 }, []),
    offered({ status: "Writing", questions: 0 }, [])
  ], [true, true, false, false, false]);
});

test("Study's Add a unit makes the unit to be planned, which sets off planning its lessons", () => {
  const addUnit = partsIn(definition.screens.course.content).find((part) => part.key === "add_unit");
  const [create] = partsIn(addUnit.content).flatMap((part) => (part.buttons || []).flatMap((button) => button.do)).filter((step) => step.create);
  assert.deepEqual([create.create.table, create.create.preset.status], ["study_units", "Planning"]);
  const watching = study.scripts.filter((script) => script.settings.watch && script.settings.watch.table === "study_units");
  assert.deepEqual(watching.map((script) => [script.key, script.settings.watch.condition]), [
    ["plan_unit", "=row.status == \"Planning\" && \"status\" in changed"],
    ["build_unit", "=\"plan\" in changed && row.plan != \"\""]
  ]);
});

const unitPage = () => partOf("unit", (part) => part.type === "record");
const unitLessons = () => partOf("unit", (part) => part.type === "list" && String(part.supporting || "").includes("lesson_state"));
const planAgain = () => partOf("unit", (part) => part.type === "button" && part.label === "Plan its lessons again");

test("Study's unit being planned says so, in place of its empty list, and offers to plan it again", () => {
  const shown = (row, lessons) => [
    unitPage().notices.filter((notice) => said(notice.showIf, { row })).map((notice) => notice.text),
    said(unitLessons().showIf, { data: { unit: row, lessons } }),
    said(planAgain().showIf, { data: { unit: row } })
  ];
  const planning = "Planning this unit's lessons. This usually takes about a minute. Then each is written, and they show here as they're ready, without reloading. Still planning after a few minutes? Press Plan its lessons again.";
  assert.deepEqual(shown({ status: "Planning" }, []), [[planning], false, true]);
  // A lesson added by hand while it's planned still shows.
  assert.deepEqual(shown({ status: "Planning" }, [{ id: "11" }]), [[planning], true, true]);
});

test("Study's unit with no lessons and none coming says to press Add a lesson", () => {
  // A unit a plan made (no status) or one whose lessons are planned (Ready): nothing is on its way.
  for (const row of [{ status: "" }, { status: "Ready" }]) {
    assert.deepEqual([unitPage().notices.filter((notice) => said(notice.showIf, { row })), said(unitLessons().showIf, { data: { unit: row, lessons: [] } }), said(planAgain().showIf, { data: { unit: row } })], [[], true, false]);
  }
  assert.equal(unitLessons().empty, "No lessons yet: press Add a lesson and it's written for you in a few minutes.");
});

test("Study's unit whose planning went wrong says why and offers to plan it again", () => {
  const problem = unitPage().notices.find((notice) => notice.tone === "danger");
  const row = { status: "Problem", note: "I couldn't plan this unit's lessons: the bot is away." };
  assert.deepEqual([
    said(problem.showIf, { row }),
    said(problem.text, { row }),
    said(problem.text, { row: { status: "Problem", note: "" } }),
    said(problem.text, { row: { status: "Problem", note: "I planned the other units added with it first: press Plan its lessons again to plan this one." } }),
    said(planAgain().showIf, { data: { unit: row } })
  ], [
    true,
    "I couldn't plan this unit's lessons: the bot is away. Press Plan its lessons again to try again.",
    "Press Plan its lessons again to try again.",
    "I planned the other units added with it first: press Plan its lessons again to plan this one.",
    true
  ]);
  // Plan its lessons again sets it to Problem, then Planning, so one stuck planning is planned again too.
  assert.deepEqual(planAgain().do.filter((step) => step.update).map((step) => step.update.set.status), ["Problem", "Planning"]);
});
