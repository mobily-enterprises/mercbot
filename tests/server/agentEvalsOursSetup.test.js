import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { evalDatabaseName } from "../../scripts/agentEvalDatabase.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// Our side of the agent evals (scripts/agent-evals-ours.mjs) runs a case's setup.py as DeepSeek Harness's side does,
// through scripts/agentEvalCase.mjs, in the developer's process, where the database's password and the AI keys live:
// the setup gets none of them. A process holding them runs the setup the way the script does, with a stand-in python3
// first on its PATH that keeps what it was run with and the environment it was given.
const CASE = new URL("../../scripts/agentEvalCase.mjs", import.meta.url).pathname;
const runFile = promisify(execFile);

test("our agent evals give a case's setup only PATH, HOME and LANG, never the developer's keys or database password", async (context) => {
  const root = await tempFolder(context, "agent-evals-ours-");
  const [bin, home, kase, folder, judge, log] = ["bin", "home", "case", "chat", "judge", "spawned.json"].map((name) => path.join(root, name));
  for (const dir of [bin, home, kase, folder, judge]) await mkdir(dir);
  await writeFile(path.join(kase, "setup.py"), "");
  // The stand-in keeps the environment it was given (its own, read as it is).
  await writeFile(path.join(bin, "python3"), `#!${process.execPath}
const given = process.env;
require("node:fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), env: given }));
`);
  await chmod(path.join(bin, "python3"), 0o755);
  const developer = {
    PATH: bin,
    HOME: home,
    TEST_DB_NAME: "mercbot_test",
    DB_PASSWORD: "the developer's database password",
    AI_PREMIUM_API_KEY: "the developer's premium key",
    EVAL_DEEPSEEK_API_KEY: "the developer's DeepSeek key"
  };
  const script = `import { runCaseSetup } from ${JSON.stringify(CASE)}; runCaseSetup(...JSON.parse(process.argv[1]));`;
  await runFile(process.execPath, ["--input-type=module", "-e", script, JSON.stringify([kase, folder, judge])], { cwd: root, env: developer });

  assert.deepEqual(JSON.parse(await readFile(log, "utf8")), {
    args: [path.join(kase, "setup.py"), folder, judge],
    env: { PATH: bin, HOME: home, LANG: "C.UTF-8" }
  });
});

test("our agent evals run on the test database's name with _eval, a database of their own", () => {
  assert.equal(evalDatabaseName({ TEST_DB_NAME: " mercbot_test " }), "mercbot_test_eval");
});

test("our agent evals refuse to start without TEST_DB_NAME, naming it", () => {
  for (const TEST_DB_NAME of [undefined, "", "  "]) {
    assert.throws(() => evalDatabaseName({ TEST_DB_NAME, DB_NAME: "mercbot" }), {
      message: "The evaluations run on a copy of the test database of their own: set TEST_DB_NAME."
    });
  }
});
