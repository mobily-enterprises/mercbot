import assert from "node:assert/strict";
import test from "node:test";
import { createShell } from "../../packages/files/src/server/shell.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A command asked for where none can run answers why, and withdraws the GitHub key it was given (D-128) at once: on a
// server without the command line installed (an empty tools folder: no gVisor, no toolbox), and on one shutting down
// (D-19). Nothing else is reached: the stand-ins for the runs, the files and the meter refuse any use.
const untouchable = new Proxy({}, { get: (_target, name) => () => { throw new Error(`${String(name)} was reached`); } });

/** A command line on a server whose tools folder is empty, and a command for bot 4 in chat seat 5 with a GitHub key. */
async function commandLine(context) {
  const shell = createShell({
    store: untouchable,
    runs: untouchable,
    env: { MERCBOT_TOOLS_DIR: await tempFolder(context, "mercbot-no-tools-") },
    meter: untouchable,
    internet: { limits: {} }
  });
  const withdrawn = [];
  const command = {
    place: { homeId: "3" }, workspaceId: "3", botId: "4", chatBotId: "5", why: "test", script: "git push",
    secret: { env: ["GH_TOKEN=stand-in"], hide: ["stand-in"], ended: async () => withdrawn.push("key") }
  };
  return { shell, command, withdrawn };
}

test("a command on a server without the command line answers that it isn't installed, and withdraws its key", async (context) => {
  const { shell, command, withdrawn } = await commandLine(context);
  assert.equal(shell.available(), false);
  assert.deepEqual(await shell.start(command), { status: "unavailable", error: "The command line isn't installed on this server." });
  assert.deepEqual(withdrawn, ["key"]);
});

test("a command on a server shutting down answers that it is, and withdraws its key", async (context) => {
  const { shell, command, withdrawn } = await commandLine(context);
  await shell.drain();
  assert.deepEqual(await shell.start(command), { status: "unavailable", error: "This server is shutting down; try again in a moment." });
  assert.deepEqual(withdrawn, ["key"]);
});
