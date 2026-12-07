import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { membersOn } from "../support/appsFeatures.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// To-dos installed again in the same home, as a person can (D-130, D-149): removed and installed again, and installed
// as a copy beside it. Each publishes, its template's tests passing, on the shared tables the first install made, which
// stay when an app is removed (tables are never deleted). A browser spec once saw "No table …" here: its clean-up deletes
// the tables' rows behind the server, which no person can (tests/support/homeAdditions.mjs).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** The bots' records as a home without bots has them, whose app chats a removed app puts away: none here. */
const recordsOn = (knex) => ({
  directory: {
    listHomeBots: async () => [],
    homeBotFaces: async () => [],
    findBot: async () => null,
    ensureMainBot: async () => ({ id: "0", name: "Mercbot", color: "#1C1C1C", made: false })
  },
  rules: { chatBotRule: ({ caller }) => caller.kind !== "anonymous", personalRule: ({ caller }) => caller.kind !== "anonymous" },
  chats: { ...membersOn(knex), putAwayAppChats: async () => {}, bringBackAppChats: async () => {} }
});

test("To-dos removed and installed again publishes, and so does a copy installed beside it, on the same shared tables", async (context) => {
  const knex = await connectTestDatabase();
  const home = await appsHome(context, { slug: "todos-again", knex, records: recordsOn(knex) });
  // After the home's own cleanup, which uses it.
  context.after(() => knex.destroy());
  const ctx = await asOwner(home);
  const { installTemplate, publishDraft, appRemoval, registry } = home.apps;
  const tableIds = async () => Object.fromEntries((await registry.loadTables(home.options)).filter((table) => ["todos", "todo_lists", "departments"].includes(table.key)).map((table) => [table.key, table.id]));

  const first = await installTemplate(ctx, "todos");
  assert.deepEqual(first.errors, []);
  assert.equal((await publishDraft(ctx, first.app.slug, { canManage: true })).number, 1);
  const tables = await tableIds();

  await appRemoval.remove({ actor: ctx.actor, canManage: true }, first.app.slug, home.options);
  const again = await installTemplate(ctx, "todos");
  assert.deepEqual([again.app.name, again.errors], ["To-dos", []]);
  assert.equal((await publishDraft(ctx, again.app.slug, { canManage: true })).number, 1);

  const copy = await installTemplate(ctx, "todos", { again: true });
  assert.deepEqual([copy.app.name, copy.errors], ["To-dos copy 2", []]);
  assert.equal((await publishDraft(ctx, copy.app.slug, { canManage: true })).number, 1);
  assert.deepEqual(await tableIds(), tables, "the same shared tables throughout");
});
