import assert from "node:assert/strict";
import test from "node:test";
import { createShell } from "../../packages/files/src/server/shell.js";

// A bot's working folder is emptied as its job ends (D-184), never while one of its commands runs: on this server or on
// another, which only the runs' records know (a person's next message may be answered by the other web server while a
// command goes on in the background here). The hourly sweep empties the ones untouched for a week.
const DAY = 86400 * 1000;
function shellWith({ running = [], folders = [] } = {}) {
  const cleared = [];
  const shell = createShell({
    store: { work: { clear: async (id) => cleared.push(String(id)), list: async () => folders } },
    runs: { running: async (chatBotId) => running.includes(String(chatBotId)) },
    env: {},
    meter: {},
    internet: { limits: {} }
  });
  return { shell, cleared };
}

test("a bot's working folder isn't emptied while one of its commands runs on any server", async () => {
  const { shell, cleared } = shellWith({ running: ["23"] });
  assert.equal(await shell.clearWork("23"), false);
  assert.equal(await shell.clearWork("24"), true);
  assert.deepEqual(cleared, ["24"]);
});

test("the sweep empties working folders untouched for a week, and only those", async () => {
  const now = Date.now();
  const { shell, cleared } = shellWith({
    running: ["9"],
    folders: [{ chatBotId: "5", modified: now - 8 * DAY }, { chatBotId: "6", modified: now - 6 * DAY }, { chatBotId: "9", modified: now - 30 * DAY }]
  });
  await shell.clearOldWork({ now });
  assert.deepEqual(cleared, ["5"], "a week old, and not one whose command runs");
});
