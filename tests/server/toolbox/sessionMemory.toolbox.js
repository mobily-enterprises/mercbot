// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import test from "node:test";
import { seedChat } from "../../support/chatFixtures.mjs";
import { cleanupStack } from "../../support/cleanupStack.mjs";
import { moduleClock } from "../../support/moduleClock.mjs";
import { startShell } from "../../support/ownedHandles.mjs";
import { fileStoreIn, tempFolder } from "../../support/tempFolder.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { __testables } from "../../../packages/files/src/server/shell.js";
import { toolboxSkip } from "../../support/toolbox.mjs";

const { LIMITS } = __testables;

// A computer's command-line session (D-47) has its memory watched as a command's sandbox has: every 5 s it's read, and a
// session past the whole sandbox's limit is ended and forgotten, so the Terminal has none to attach to and the bot's
// next command starts in a fresh sandbox. The watch's ticks pass on a clock the test moves; the limit here is a single
// byte, which any session is past.

const SKIP = toolboxSkip(["gvisor"]);
const SANDBOX = "packages/files/src/server/gvisor.js";

test("a computer's session past the sandbox's memory is ended, and the bot's next command starts fresh", { skip: SKIP }, async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const store = fileStoreIn(await tempFolder(cleanup, "mercbot-session-memory-"));
  const userId = String((await knex("users").orderBy("id").first())?.id);
  const [home] = await knex("workspaces").insert({ slug: `session-memory-${Date.now()}`, name: "Session memory", owner_user_id: userId, is_personal: false }).returning("id");
  const workspaceId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: workspaceId }).del());
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Shelly", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  const chat = await seedChat(knex, { homeId: workspaceId, kind: "public", people: [userId], bots: [botId] });
  const chatBotId = String(chat.chatBotIds.get(botId));
  const { shell } = await startShell(knex, cleanup, { store, limits: { ...LIMITS, sandboxMemory: 1 } });
  const place = store.placeFor({ homeId: workspaceId, chatId: chat.id, chatKind: "public", botId });
  const go = (script) => shell.start({ place, workspaceId, botId, chatBotId, userId, why: "test", script, maxSeconds: 60 });
  // The sandboxes' memory watches (gvisor.js everyFreeTick) wait on this clock.
  const clock = moduleClock(context, SANDBOX);

  assert.ok(await shell.attach({ key: chatBotId, place, label: "Shelly's commands" }));
  cleanup.after(() => shell.detach(chatBotId));
  const kept = await go("echo kept > /tmp/kept.txt; echo in-session");
  assert.deepEqual([kept.status, kept.output], ["done", "in-session\n"]);
  assert.notEqual(shell.terminalCommand(chatBotId), null);

  await clock.advance(5000);
  // The watch reads the session's memory (runsc events) and ends it: the bound only catches a session never ended.
  const giveUpAt = Date.now() + 30_000;
  while (shell.terminalCommand(chatBotId) !== null && Date.now() < giveUpAt) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(shell.terminalCommand(chatBotId), null, "the Terminal has no session to attach to");
  const fresh = await go("cat /tmp/kept.txt 2>&1");
  assert.deepEqual([fresh.status, fresh.output], ["failed", "cat: /tmp/kept.txt: No such file or directory\n"]);
});
