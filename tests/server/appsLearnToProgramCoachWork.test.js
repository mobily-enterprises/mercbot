import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What Learn to program asks of Coach (the app's bot) and does with its answers: what a course's plan and a lesson's
// writing are sent with, a plan it can't use, and how a written lesson is checked on the computer before it's ready (each
// way it can fail, and its quiz). These read the record calls and Coach's and the computer's calls as the scripts make
// them, the computer a stand-in answering as computer.run does.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());
const scriptCode = (key) => __testables.TEMPLATES.find((entry) => entry.key === "learn_to_program").scripts.find((entry) => entry.key === key).code;
/** A constant of a script's code, as the script has it: `const NAME = <JSON>;` on one line. */
const constant = (key, name) => JSON.parse(new RegExp(`^const ${name} = (.*);$`, "mu").exec(scriptCode(key))[1]);

/** A run of `key`, with every host call besides records' kept as [group, operation, args]. */
async function run(key, input, records, answers = {}, answer = () => undefined) {
  const host = [];
  const { value, calls } = await runTemplateScript(pool, "learn_to_program", key, { input, records, today: "2026-06-08", ...answers }, (group, operation, args, call) => {
    if (group !== "records") host.push([group, operation, args]);
    return answer(group, operation, args, call);
  });
  return { value, calls, host };
}
const writes = (calls) => calls.filter(({ operation }) => ["create", "update", "markObsolete"].includes(operation)).map(({ operation, args }) => [operation, ...args]);
const changed = (field) => ({ changes: [{ action: "update", changed: [field], record: { id: "1" } }] });

test("plan_course sends Coach the course's language, goal, level, what to change and the lessons it has", async () => {
  const records = {
    prog_courses: [{ goal: "Games", language: "Python", level: "I know a little", status: "Planning", changes: "More about loops" }],
    prog_units: [{ course: "1", title: "Basics", about: "Values and functions", position: 1 }],
    prog_lessons: [
      { course: "1", unit: "1", title: "Hello", goal: "write greet(name)", position: 101, status: "New" },
      { course: "1", unit: "1", title: "Old one", goal: "write old()", position: 102, status: "Put away" }
    ]
  };
  const { host } = await run("plan_course", changed("status"), records, { ai: { work: {} } });
  const [[, , [{ items }]]] = host;
  assert.deepEqual(items, [{
    record: { table: "prog_courses", id: "1" },
    text: [
      "Language: Python",
      "What I want to learn and do: Games",
      "How much I know already: I know a little",
      "What to change this time: More about loops",
      "The course so far (keep the exact titles of the lessons that stay):",
      "UNIT: Basics | Values and functions",
      "LESSON: Hello | write greet(name)"
    ].join("\n")
  }]);
});

test("write_lessons sends Coach the lesson with its course, unit, the lessons before it, what to change, the format and its language's test rules", async () => {
  const records = {
    prog_courses: [{ title: "JavaScript for websites", goal: "Websites", language: "JavaScript", level: "I know a little", status: "Writing" }],
    prog_units: [{ course: "1", title: "Basics", about: "Values and functions", position: 1 }],
    prog_lessons: [
      { course: "1", unit: "1", title: "Sums", goal: "write sum(list)", position: 102, status: "Writing", request: "Use a for...of loop" },
      { course: "1", unit: "1", title: "Hello", goal: "write greet(name)", position: 101, status: "New" }
    ]
  };
  const { host } = await run("write_lessons", changed("status"), records, { ai: { work: {} } });
  const [[, , [{ bot, items, into }]]] = host;
  const text = [
    "The course: JavaScript for websites, in JavaScript, for someone who wants to: Websites (I know a little)",
    "Unit: Basics - Values and functions",
    "This lesson: Sums",
    "They will learn: write sum(list)",
    "Lessons before it (they know these): Hello (write greet(name))",
    "Change this time: Use a for...of loop",
    "",
    constant("write_lessons", "FORMAT"),
    "",
    constant("write_lessons", "TEST_RULES").JavaScript
  ].join("\n").slice(0, 7900);
  assert.deepEqual([bot, items, into], ["default", [{ record: { table: "prog_lessons", id: "1" }, text }], "material"]);
});

test("build_course refuses a plan with no units or lessons, saying to plan again", async () => {
  const records = { prog_courses: [{ goal: "Games", language: "Python", status: "Planning", plan: "Here's a great course for you!\nIt has lots of fun lessons." }] };
  const { value, calls } = await run("build_course", changed("plan"), records);
  assert.deepEqual(value, { built: [] });
  assert.deepEqual(writes(calls), [["update", "prog_courses", "1", { status: "Problem", note: "The plan came back in a shape I can't use. Press Plan again." }]]);
});

// verify_lessons: a Python lesson Coach wrote (its material), checked on the computer. With two fixes spent, a lesson that
// fails shows the problem with what the computer said; with none, it goes back to Coach.
const QUIZ = "QUIZ\nQ: What does return do?\nA: Gives a value back\nB: Prints\nC: Stops Python\nD: Nothing\nANSWER: A\nWHY: return hands the value back.";
const MATERIAL = `LESSON\nA function is a named recipe.\n${QUIZ}\nEXERCISE\nWrite double(n).\nSTARTER\ndef double(n):\n    return 0\nSOLUTION\ndef double(n):\n    return n * 2\nTESTS\nfrom solution import *\n\ndef test_doubles_three():\n    assert double(3) == 6\nEND`;
const lesson = (extra = {}) => ({
  prog_courses: [{ goal: "Games", language: "Python", status: "Writing", title: "Games" }],
  prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 2, material: MATERIAL, ...extra }]
});
const ran = (output, extra = {}) => ({ computer: { run: { exitCode: 0, output, seconds: 1, timedOut: false, files: {}, kept: {}, ...extra } } });
/** The lesson's own update: [status, check]. */
const lessonSaved = (calls) => writes(calls).filter(([operation, table]) => operation === "update" && table === "prog_lessons").map(([, , , values]) => [values.status, values.check]);

test("verify_lessons stops a lesson's tests that run past 30 seconds, saying so", async () => {
  const { calls } = await run("verify_lessons", changed("material"), lesson(), ran("✅ doubles three\nSOLUTION EXIT 0\n", { timedOut: true }));
  assert.deepEqual(lessonSaved(calls), [["Problem", "✅ doubles three\nIt ran for more than 30 seconds and was stopped."]]);
});

test("verify_lessons refuses a lesson whose starting code already passes its tests", async () => {
  const { calls } = await run("verify_lessons", changed("material"), lesson(), ran("✅ doubles three\n🎉 1 of 1 tests passed.\nSOLUTION EXIT 0\nSTART EXIT 0\n"));
  assert.deepEqual(lessonSaved(calls), [["Problem", "The starting code passes every test already, so the tests don't check the exercise:\n✅ doubles three\n🎉 1 of 1 tests passed."]]);
});

test("verify_lessons refuses an answer missing sections, naming them, without running it", async () => {
  const material = "LESSON\nA function is a named recipe.\nEXERCISE\nWrite double(n).\nTESTS\nfrom solution import *\nEND";
  const { calls, host } = await run("verify_lessons", changed("material"), lesson({ material }));
  assert.deepEqual([lessonSaved(calls), host], [[["Problem", "The answer had no starter, solution section."]], []]);
});

test("verify_lessons leaves a lesson to fix as it was when Coach can't take the fix", async () => {
  const output = "❌ doubles three\nSOLUTION EXIT 1\nSTART EXIT 1\n";
  const busy = (group) => (group === "ai" ? Promise.reject(new Error("Coach is busy")) : undefined);
  const { value, calls } = await run("verify_lessons", changed("material"), lesson({ status: "Writing", fixes: 0 }), ran(output), busy);
  assert.deepEqual([value, writes(calls)], [{ ready: [], fixing: [], problem: [] }, []]);
});

test("verify_lessons makes a passing lesson's quiz from its answer: at most five whole questions, in their order", async () => {
  const question = (number, answer) => [`**Q${number}:** Question ${number}?`, `A) First ${number}`, `B. Second ${number}`, `C: Third ${number}`, `- D: Fourth ${number}`, `ANSWER: (${answer})`, `WHY: Because ${number}.`];
  const quiz = [
    "QUIZ",
    ...question(1, "A"),
    // No D: left out.
    "Q: Half a question?", "A: One", "B: Two", "C: Three", "ANSWER: B", "WHY: Half.",
    ...question(2, "b"), ...question(3, "C"), ...question(4, "D"), ...question(5, "A"), ...question(6, "B")
  ].join("\n");
  const material = MATERIAL.replace(QUIZ, quiz);
  const { calls } = await run("verify_lessons", changed("material"), lesson({ status: "Writing", fixes: 0, material }), { ...ran("🎉 1 of 1 tests passed.\nSOLUTION EXIT 0\nSTART EXIT 1\n"), chat: { tell: { told: true } } });
  const made = writes(calls).filter(([operation, table]) => operation === "create" && table === "prog_questions").map(([, , values]) => values);
  const expected = (number, position, answer) => ({ lesson: "1", position, question: `Question ${number}?`, choice_a: `First ${number}`, choice_b: `Second ${number}`, choice_c: `Third ${number}`, choice_d: `Fourth ${number}`, answer, why: `Because ${number}.` });
  assert.deepEqual(made, [expected(1, 1, "A"), expected(2, 2, "B"), expected(3, 3, "C"), expected(4, 4, "D"), expected(5, 5, "A")]);
});
