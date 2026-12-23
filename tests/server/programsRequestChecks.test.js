import assert from "node:assert/strict";
import { mkdir, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createPrograms } from "../../packages/files/src/server/programs.js";
import { commandParts } from "../../packages/files/src/server/shell.js";
import { testServerEnv } from "../support/testEnv.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// What an app's program is given (D-146), checked before anything starts (programs.js checkedRequest): each refusal is
// "invalid", in the words the script's author reads, and the meter is never asked for a block. The server has gVisor's
// runsc and the toolbox where it looks for them (a runsc that is never started: every run here is refused first).
const dir = await tempFolder({ after: (work) => test.after(work) }, "mb-programs-checks-");
const toolbox = path.join(dir, "toolbox");
await mkdir(path.join(toolbox, "etc"), { recursive: true });
await writeFile(path.join(toolbox, "etc", "mercbot-toolbox"), "");
await writeFile(path.join(dir, "runsc"), "");
const env = testServerEnv({ MERCBOT_RUNSC: path.join(dir, "runsc"), MERCBOT_TOOLBOX_DIR: toolbox, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_SANDBOX_USER: "" });

/** A record's file of `bytes` bytes (sparse: nothing is written), as a program's input. */
async function recordFile(name, bytes) {
  const source = path.join(dir, name);
  await writeFile(source, "");
  await truncate(source, bytes);
  return source;
}

/**
 * The refusal an app's program answers with `request` (a script's computer.run, bot 7 of home 3 for person 5), and
 * whether the meter was asked for a block before it.
 */
async function refusalOf(request) {
  let blocks = 0;
  const meter = { startComputation: async () => ((blocks += 1), { blockSeconds: 600, renew: async () => true, settle: async () => {} }) };
  const programs = createPrograms({ env, meter, internet: { limits: commandParts.LIMITS.internet, forGateway: () => null } });
  const refusal = await programs.run({ workspaceId: 3, botId: 7, userId: 5, command: "python3 main.py", ...request }).then(
    () => null,
    (error) => ({ kind: error.programRefusal, message: error.message })
  );
  return { ...refusal, blocks };
}

const invalid = (message) => ({ kind: "invalid", message, blocks: 0 });

test("an empty command is refused", async () => {
  assert.deepEqual(await refusalOf({ command: "  " }), invalid("command is the command line to run, 1 to 4,000 characters, such as \"python3 main.py\""));
});

test("a command over 4,000 characters is refused", async () => {
  assert.deepEqual(await refusalOf({ command: "x".repeat(4001) }), invalid("command is the command line to run, 1 to 4,000 characters, such as \"python3 main.py\""));
});

test("a file of the script's with a name a program can't have is refused, saying what a name may hold", async () => {
  assert.deepEqual(
    await refusalOf({ files: { "../main.py": "print(1)" } }),
    invalid("\"../main.py\" isn't a file name a program can have: letters, digits, _ . - and up to 3 folders, like \"tests/check.py\"")
  );
});

test("a record's file with a name a program can't have is refused", async () => {
  const source = await recordFile("photo-name.jpg", 10);
  assert.deepEqual(await refusalOf({ inputs: [{ name: ".hidden.jpg", source }] }), invalid("\".hidden.jpg\" isn't a file name a program can have"));
});

test("a file of the script's that isn't text is refused", async () => {
  assert.deepEqual(await refusalOf({ files: { "main.py": 42 } }), invalid("file main.py isn't text"));
});

test("an app's own file that isn't text is refused, named as the app's", async () => {
  assert.deepEqual(await refusalOf({ readOnlyFiles: { "lib.py": null } }), invalid("the app's file lib.py isn't text"));
});

test("a file over 1,000,000 characters is refused", async () => {
  assert.deepEqual(await refusalOf({ files: { "data.csv": "x".repeat(1000001) } }), invalid("file data.csv is over 1000000 characters"));
});

test("a file named as one of the app's own files is refused, as a run can't replace it", async () => {
  assert.deepEqual(
    await refusalOf({ files: { "lib.py": "x = 2" }, readOnlyFiles: { "lib.py": "x = 1" } }),
    invalid("lib.py is one of the app's own files, which a run can't replace: give yours another name")
  );
});

test("a record's file named as a file of the script's is refused", async () => {
  const source = await recordFile("same-name.csv", 10);
  assert.deepEqual(await refusalOf({ files: { "data.csv": "a,b" }, inputs: [{ name: "data.csv", source }] }), invalid("two of the files have the same name"));
});

test("over 40 files a run are refused", async () => {
  const files = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`part${index}.txt`, "x"]));
  assert.deepEqual(await refusalOf({ files, readOnlyFiles: { "lib.py": "x = 1" } }), invalid("at most 40 files a run"));
});

test("files over 2,000,000 characters in all are refused", async () => {
  const files = { "a.txt": "x".repeat(1000000), "b.txt": "x".repeat(999999) };
  assert.deepEqual(await refusalOf({ files, readOnlyFiles: { "lib.py": "xx" } }), invalid("the files are over 2000000 characters in all"));
});

test("records' files over 160 MB in all are refused", async () => {
  const first = await recordFile("first.bin", 80 * 1024 * 1024);
  const second = await recordFile("second.bin", 80 * 1024 * 1024 + 1);
  assert.deepEqual(
    await refusalOf({ inputs: [{ name: "first.bin", source: first }, { name: "second.bin", source: second }] }),
    invalid("the records' files are over 160 MB in all")
  );
});

test("over 5 files to bring back are refused", async () => {
  assert.deepEqual(
    await refusalOf({ bring: ["a.json", "b.json", "c.json", "d.json", "e.json", "f.json"] }),
    invalid("bring names at most 5 files the program writes, like \"out.json\"")
  );
});

test("a file to bring back with a name a program can't have is refused", async () => {
  assert.deepEqual(
    await refusalOf({ bring: ["/etc/passwd"] }),
    invalid("\"/etc/passwd\" isn't a file name a program can have: letters, digits, _ . - and up to 3 folders, like \"out.json\"")
  );
});

test("over 3 files to keep are refused", async () => {
  const handle = async () => null;
  assert.deepEqual(
    await refusalOf({ keep: { "a.png": handle, "b.png": handle, "c.png": handle, "d.png": handle } }),
    invalid("keep names at most 3 files the program writes")
  );
});

test("a file to keep with a name a program can't have is refused", async () => {
  assert.deepEqual(
    await refusalOf({ keep: { "../a.png": async () => null } }),
    invalid("\"../a.png\" isn't a file name a program can have: letters, digits, _ . - and up to 3 folders, like \"chart.png\"")
  );
});
