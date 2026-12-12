import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import { quote } from "../../packages/computer/src/server/shellQuote.js";

// A value in the scripts a computer's desktop runs (shellQuote.js: the dock's launchers, desktop.js, and Chrome's sandbox
// script, desktopSandbox.js) is one shell word holding exactly the value, whatever quotes, spaces or shell syntax it has.

const run = promisify(execFile);

test("a quoted value reaches the program as exactly that value, quotes, dollars and semicolons included", async () => {
  const value = `it's "a" $file; rm -rf $(echo x) \`id\` \\ end`;
  const { stdout } = await run("/bin/sh", ["-c", `printf %s ${quote(value)}`], { env: { PATH: process.env.PATH } });
  assert.equal(stdout, value);
});

test("a quoted value with spaces stays one word", async () => {
  const { stdout } = await run("/bin/sh", ["-c", `printf '[%s]' ${quote("two words")} ${quote("")}`], { env: { PATH: process.env.PATH } });
  assert.equal(stdout, "[two words][]");
});
