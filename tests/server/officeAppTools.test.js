import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// The office apps' two tools (D-20, D-21): app_help reads what an app can do, use_app calls one of its tools. What an app
// refuses reaches the bot as its error, and each of the bot's files an app's answer names gets a card under the reply.
// The apps are a stand-in session answering as officeApps.js's does: help's words, or a call's { ok, text }.

// Bot 2's turn in public chat 4 of home 1, its seat there 9.
const SEAT = Object.freeze({ id: "2", workspace_id: "1", user_id: "3", chat_id: "4", chat_bot_id: "9", chat: { id: "4", kind: "public" } });

/** A turn whose office session answers `help` and `call` as given, and the calls it was asked. */
async function officeTurn(context, { help, call }) {
  const store = fileStoreIn(await tempFolder(context, "mb-office-"));
  const place = store.placeFor({ homeId: "1", chatId: "4", chatKind: "public", botId: "2" });
  const calls = [];
  const session = () => ({
    help,
    call: async (...args) => {
      calls.push(args);
      return call(...args);
    },
    close() {}
  });
  const run = buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: null, files: { store, apps: { session } }, place, seat: SEAT }));
  return { run, calls };
}

test("app_help gives an app's refusal to the bot as its error", async (context) => {
  const { run } = await officeTurn(context, {
    help: async (_app, tool) => {
      throw new Error(`GridCraft has no tool called ${tool}.`);
    },
    call: async () => ({ ok: true, text: "" })
  });
  assert.deepEqual(await run.tools.appHelp.execute({ app: "sheet", tool: "make_pivot" }), { error: "GridCraft has no tool called make_pivot." });
});

test("use_app gives an app's refusal to the bot as its error, and no file gets a card", async (context) => {
  const { run, calls } = await officeTurn(context, { help: async () => "", call: async () => ({ ok: false, text: "No such sheet: Q3 in /files/chat/Budget.xlsx" }) });
  assert.deepEqual(await run.tools.useApp.execute({ app: "sheet", tool: "write_cells", arguments: { path: "/files/chat/Budget.xlsx", sheet: "Q3" } }), {
    error: "No such sheet: Q3 in /files/chat/Budget.xlsx"
  });
  assert.deepEqual(calls, [["sheet", "write_cells", { path: "/files/chat/Budget.xlsx", sheet: "Q3" }]]);
  assert.deepEqual(run.savedFiles(), []);
});

test("each of the bot's files an app's answer names gets a card under the reply", async (context) => {
  const text = "Saved /files/chat/Budget.xlsx and \"/files/bot/Reports/q1.pdf\"; the sheet is at /tmp/gridcraft/work.xlsx, the folder /files/shared/Plans.";
  const { run } = await officeTurn(context, { help: async () => "", call: async () => ({ ok: true, text }) });
  assert.deepEqual(await run.tools.useApp.execute({ app: "sheet", tool: "save_as", arguments: {} }), { result: text });
  assert.deepEqual(run.savedFiles(), ["/files/chat/Budget.xlsx", "/files/bot/Reports/q1.pdf"]);
});
