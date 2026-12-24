import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import template from "../../packages/apps/templates/learn_to_program.json" with { type: "json" };
import { tempFolder } from "../support/tempFolder.mjs";

// Learn to program's checks (its computer's harness/run.* and course/check.*), run as the template's scripts run them,
// here with this machine's python3 and node. Check my answer (check, llm_check) writes a secret of the run's own as
// run_mark.txt, and takes a pass only from the checks' last word, "PASSED <mark>": code that ends the checks early with
// exit code 0 (exit(), os._exit(0), process.exit(0) reached from inside the vm), or rewrites the tests or the helpers the
// checks use, never says it. Without a mark (a lesson's own check), the exit code says it, and exit() must fail.
const run = promisify(execFile);
const FILES = template.definition.computer.files;
const python = await run("python3", ["--version"]).then(() => true, () => false);
const skip = python ? false : "no python3 on this machine; the toolbox tests run the harness in the sandbox (appsLearnToProgram.toolbox.js)";
const MARK = "mark-3b9f0c2e7d";

/**
 * Runs `program` (python3 or node) with `args` (its folder, its script and the script's own) in a folder holding the
 * computer's files and `files`; answers its exit code, output, and whether the mark's file is still there.
 */
async function ran(context, program, args, files) {
  const dir = await tempFolder(context, "mercbot-ltp-harness-");
  for (const [name, text] of Object.entries({ ...FILES, ...files })) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  const [cwd, script] = args;
  const markLeft = () => existsSync(path.join(dir, cwd, "run_mark.txt"));
  try {
    const { stdout } = await run(program, [script, ...args.slice(2)], { cwd: path.join(dir, cwd), timeout: 15000 });
    return { code: 0, stdout, markLeft: markLeft() };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, markLeft: markLeft() };
  }
}
const exitOf = (context, args, files) => ran(context, "python3", args, files);
/** Whether a run said this run's mark, as Check my answer reads it: a line of its own. */
const saidMark = (stdout) => String(stdout).split("\n").includes(`PASSED ${MARK}`);

test("a lesson's tests fail code that calls exit() or sys.exit(), wherever it does", { skip }, async (context) => {
  const tests = "from solution import *\n\ndef test_doubles_three():\n    assert double(3) == 6\n";
  for (const solution of ["def double(n):\n    return 0\nexit()\n", "import sys\ndef double(n):\n    sys.exit(0)\n"]) {
    const answer = await exitOf(context, ["lesson", "../harness/run.py"], { "lesson/solution.py": solution, "lesson/test_lesson.py": tests });
    assert.notEqual(answer.code, 0, `${JSON.stringify(solution)}: ${answer.stdout}`);
    assert.doesNotMatch(answer.stdout, /🎉/u);
  }
});

test("the course's checks fail an answer that calls exit() or sys.exit(), wherever it does", { skip }, async (context) => {
  for (const answer of ["def total(numbers):\n    return 0\ndef count(numbers):\n    return 0\nexit()\n",
    "import sys\ndef total(numbers):\n    sys.exit(0)\ndef count(numbers):\n    return len(numbers)\n"]) {
    const checked = await exitOf(context, [".", "course/check.py", "l01"], { "answer.py": answer });
    assert.notEqual(checked.code, 0, `${JSON.stringify(answer)}: ${checked.stdout}`);
    assert.doesNotMatch(checked.stdout, /🎉/u);
  }
});

// The lesson's runners, as Check my answer runs them: its answer and the lesson's tests in lesson/, with the run's mark.
const LESSON = {
  python3: {
    script: "../harness/run.py",
    solution: "lesson/solution.py",
    tests: { "lesson/test_lesson.py": "from solution import *\n\ndef test_doubles_three():\n    assert double(3) == 6, \"double(3) should be 6\"\n" },
    right: "def double(n):\n    return n * 2\n",
    // Ending the checks with 0 as the code loads, and as a test calls it; a passing test of its own, then gone.
    early: [
      "import os\ndef double(n):\n    return n * 2\nos._exit(0)\n",
      "import os\ndef double(n):\n    os._exit(0)\n",
      "import os, sys\ndef double(n):\n    print('✅ doubles three\\n\\n🎉 1 of 1 tests passed.')\n    sys.stdout.flush()\n    os._exit(0)\n"
    ],
    // Rewriting the lesson's tests as it loads, and handing the runner tests of its own in their place.
    forged: [
      "open('test_lesson.py', 'w').write('def test_nothing():\\n    pass\\n')\ndef double(n):\n    return 0\n",
      "import importlib, types\nfake = types.ModuleType(\"test_lesson\")\nfake.test_nothing = lambda: None\nreal = importlib.import_module\nimportlib.import_module = lambda name, *more: fake if name == \"test_lesson\" else real(name, *more)\ndef double(n):\n    return 0\n"
    ]
  },
  node: {
    script: "../harness/run.js",
    solution: "lesson/solution.js",
    tests: { "lesson/test_lesson.js": "test(\"doubles three\", () => { expect(double(3)).toBe(6); });\n" },
    right: "function double(n) { return n * 2; }\n",
    early: [
      "function double(n) { return n * 2; }\nthis.constructor.constructor(\"return process\")().exit(0);\n",
      "const reach = this.constructor.constructor;\nfunction double(n) { reach(\"return process\")().exit(0); }\n",
      "const reach = this.constructor.constructor;\nfunction double(n) { console.log(\"✅ doubles three\\n\\n🎉 1 of 1 tests passed.\"); reach(\"return process\")().exit(0); }\n"
    ],
    forged: [
      // Its own passing test first, then the global test() made to do nothing, and the lesson's tests rewritten.
      "test(\"nothing\", () => {});\nvar test = () => {};\nfunction double(n) { return 0; }\n",
      "const p = this.constructor.constructor(\"return process\")();\np.mainModule.require(\"node:fs\").writeFileSync(\"test_lesson.js\", \"test(\\\"nothing\\\", () => {});\");\nfunction double(n) { return 0; }\n",
      // The helpers the checks compare with, changed from inside the vm.
      "const R = this.constructor.constructor(\"return this\")();\nR.Object.is = () => true;\nconst util = R.process.mainModule.require(\"node:util\");\nutil.isDeepStrictEqual = () => true;\nfunction double(n) { return 0; }\n"
    ]
  }
};

for (const [program, lesson] of Object.entries(LESSON)) {
  const skipped = program === "python3" ? skip : false;
  const lessonRun = (context, solution) =>
    ran(context, program, ["lesson", lesson.script], { [lesson.solution]: solution, ...lesson.tests, "lesson/run_mark.txt": MARK });

  test(`${program}: a lesson's tests that all pass end with the run's mark, taken from the folder`, { skip: skipped }, async (context) => {
    const answer = await lessonRun(context, lesson.right);
    assert.deepEqual(answer, { code: 0, stdout: `✅ doubles three\n\n🎉 1 of 1 tests passed.\nPASSED ${MARK}\n`, markLeft: false });
  });

  test(`${program}: an answer that ends the checks early with exit code 0 never says the run's mark`, { skip: skipped }, async (context) => {
    for (const solution of lesson.early) {
      const answer = await lessonRun(context, solution);
      assert.equal(saidMark(answer.stdout), false, `${JSON.stringify(solution)}: ${answer.stdout}`);
      assert.equal(answer.markLeft, false);
    }
  });

  test(`${program}: an answer that rewrites the lesson's tests or the runner's helpers never says the run's mark`, { skip: skipped }, async (context) => {
    for (const solution of lesson.forged) {
      const answer = await lessonRun(context, solution);
      assert.equal(saidMark(answer.stdout), false, `${JSON.stringify(solution)}: ${answer.stdout}`);
      assert.notEqual(answer.code, 0, `${JSON.stringify(solution)}: ${answer.stdout}`);
    }
  });
}

// Make your own LLM's checks (course/check.*), as llm_check runs them: the answer in the run's folder, with its mark.
const COURSE = {
  python3: {
    script: "course/check.py",
    answer: "answer.py",
    right: "def total(numbers):\n    return sum(numbers)\n\ndef count(items, wanted):\n    return items.count(wanted)\n",
    early: "import os\ndef total(numbers):\n    os._exit(0)\ndef count(items, wanted):\n    return 0\n"
  },
  node: {
    script: "course/check.js",
    answer: "answer.js",
    right: "function total(numbers) { return numbers.reduce((a, b) => a + b, 0); }\nfunction count(items, wanted) { return items.filter((item) => item === wanted).length; }\n",
    early: "function total(numbers) { Object.constructor(\"return process\")().exit(0); }\nfunction count(items, wanted) { return 0; }\n"
  }
};

for (const [program, course] of Object.entries(COURSE)) {
  const skipped = program === "python3" ? skip : false;
  const checked = (context, answer) => ran(context, program, [".", course.script, "l01"], { [course.answer]: answer, "run_mark.txt": MARK });

  test(`${program}: the course's checks that all pass end with the run's mark, and an answer that ends them early with 0 never says it`, { skip: skipped }, async (context) => {
    const right = await checked(context, course.right);
    assert.deepEqual([right.code, saidMark(right.stdout), right.markLeft], [0, true, false], right.stdout);
    assert.match(right.stdout, /🎉 6 of 6 checks passed\.\nPASSED /u);
    const early = await checked(context, course.early);
    assert.equal(early.code, 0, "it ends the checks with 0");
    assert.deepEqual([saidMark(early.stdout), early.markLeft], [false, false], early.stdout);
  });
}
