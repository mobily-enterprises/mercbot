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
