import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// send_files names a file it couldn't find with the closest of the bot's files (D-48): the three whose names share the
// most letter triples with it, closest first, leaving out those that share none.

// Bot 2's turn in its private chat 4 of home 1, its seat there 9.
const SEAT = Object.freeze({ id: "2", workspace_id: "1", user_id: "3", chat_id: "4", chat_bot_id: "9", chat: { id: "4", kind: "private" } });

/** A turn on a real file store holding `names` in /files/chat. */
async function turnWith(context, names) {
  const store = fileStoreIn(await tempFolder(context, "mb-closest-"));
  const place = store.placeFor({ homeId: "1", chatId: "4", chatKind: "private", botId: "2" });
  await store.prepare(place);
  for (const name of names) await writeFile(await store.resolve(place, `/files/chat/${name}`), name);
  return buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: null, files: { store, apps: { session: () => ({ close() {} }) } }, place, seat: SEAT }));
}

test("a missing file is named with the three closest files, closest first", async (context) => {
  // Shared triples with "week-plan-2": 9, 8, 4, 2 and none.
  const run = await turnWith(context, ["weekly.pdf", "invoice.xlsx", "plan-2.pdf", "week-plan-page-2.pdf", "week-plan-2.docx"]);
  const { attached, notFound } = await run.tools.sendFiles.execute({ paths: ["/files/chat/week-plan-2.pdf"] });
  assert.deepEqual(attached, []);
  assert.deepEqual(notFound, [{ path: "/files/chat/week-plan-2.pdf", closest: ["/files/chat/week-plan-2.docx", "/files/chat/week-plan-page-2.pdf", "/files/chat/plan-2.pdf"] }]);
});

test("a missing file whose name shares nothing with any file is named with no closest files", async (context) => {
  const run = await turnWith(context, ["weekly.pdf", "invoice.xlsx"]);
  const { notFound } = await run.tools.sendFiles.execute({ paths: ["/files/chat/zzz.pdf"] });
  assert.deepEqual(notFound, [{ path: "/files/chat/zzz.pdf", closest: [] }]);
});
