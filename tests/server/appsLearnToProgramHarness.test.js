import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import template from "../../packages/apps/templates/learn_to_program.json" with { type: "json" };
import { tempFolder } from "../support/tempFolder.mjs";

// Learn to program's Python checks (its computer's harness/run.py and course/check.py), run as the template's scripts run
// them, here with this machine's python3: a pass is decided by the exit code alone (check and llm_check), so code that
// calls exit() or sys.exit() must fail, never end the checks with a 0.
const run = promisify(execFile);
const FILES = template.definition.computer.files;
const python = await run("python3", ["--version"]).then(() => true, () => false);
const skip = python ? false : "no python3 on this machine; the toolbox tests run the harness in the sandbox (appsLearnToProgram.toolbox.js)";

/** Runs `command`'s python3 script in a folder holding the computer's files and `files`; answers its exit code and output. */
async function exitOf(context, args, files) {
  const dir = await tempFolder(context, "mercbot-ltp-harness-");
  for (const [name, text] of Object.entries({ ...FILES, ...files })) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  const [cwd, script] = args;
  try {
    const { stdout } = await run("python3", [script, ...args.slice(2)], { cwd: path.join(dir, cwd), timeout: 15000 });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.code, stdout: error.stdout };
  }
}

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
