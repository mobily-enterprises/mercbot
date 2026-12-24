import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { tempFolder } from "../support/tempFolder.mjs";

// The developer's agent evals (scripts/agent-evals-dsh.mjs) run an outside agent, the case's setup and the judge on the
// files that agent wrote: none of them gets the developer's own environment, where the database's password and every
// other key live, only what running needs and the one model key the agent uses. The script runs on two cases of the
// test's own, with stand-ins for python3, npx and node first on its PATH that keep the environment each was given.
const SCRIPT = new URL("../../scripts/agent-evals-dsh.mjs", import.meta.url).pathname;
const runFile = promisify(execFile);

/**
 * A stand-in for `program` in `bin` that adds what it was run with, and the environment the script gave it (its own,
 * read as it is), to `log`.
 */
async function standIn(bin, program, log) {
  const file = path.join(bin, program);
  await writeFile(file, `#!${process.execPath}
const given = process.env;
const file = require("node:path").basename(process.argv[2] || "");
require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify({ program: ${JSON.stringify(program)}, file, env: given }) + "\\n");
`);
  await chmod(file, 0o755);
}

test("the agent evals give the agent, a case's setup and its judge only the environment running them needs", async (context) => {
  const root = await tempFolder(context, "agent-evals-");
  const [bin, home, log] = [path.join(root, "bin"), path.join(root, "home"), path.join(root, "spawned.jsonl")];
  await mkdir(bin);
  await mkdir(home);
  for (const program of ["python3", "npx", "node"]) await standIn(bin, program, log);
  // A case with a setup and a Python judge, and one with a JavaScript judge.
  const cases = path.join(root, "tests/agent-evals/shared");
  const files = { python: { "prompt.md": "Fix it.", "setup.py": "", "judge.py": "" }, script: { "prompt.md": "Fix it.", "judge.test.js": "" } };
  for (const [name, written] of Object.entries(files)) {
    await mkdir(path.join(cases, name), { recursive: true });
    for (const [file, text] of Object.entries(written)) await writeFile(path.join(cases, name, file), text);
  }
  // The developer's environment: the one model key, and their own settings and secrets, which no case may see.
  const developer = {
    PATH: bin,
    HOME: home,
    AI_PREMIUM_API_KEY: "premium-test-key",
    DSH_DIR: path.join(root, "dsh"),
    DB_PASSWORD: "the developer's database password",
    PAYMENTS_SECRET_KEY: "the developer's payments key",
    AUTH_LOCAL_SESSION_SECRET: "the developer's session secret"
  };
  for (const only of ["python", "script"]) {
    await runFile(process.execPath, [SCRIPT, "--runs", "1", "--only", only, "--label", only], { cwd: root, env: developer });
  }

  const spawned = (await readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  const running = { PATH: bin, HOME: home, LANG: "C.UTF-8" };
  const agent = { ...running, TOGETHER_API_KEY: "premium-test-key", DSH_HOME: path.join(root, "dsh", "home") };
  assert.deepEqual(spawned, [
    { program: "python3", file: "setup.py", env: running },
    { program: "npx", file: "-y", env: agent },
    { program: "python3", file: "judge.py", env: running },
    { program: "npx", file: "-y", env: agent },
    { program: "node", file: "--test", env: running }
  ]);
});
