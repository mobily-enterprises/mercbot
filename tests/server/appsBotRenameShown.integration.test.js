import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A button that asks a bot keeps the bot by id (D-35, definitions.js mapBots), so renaming the bot never touches the
// app: the app shows the bot's new name.

test("a button's bot that is renamed shows its new name", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const { userId, workspaceId, options, apps: capability } = await appsHome(cleanup, { slug: "apps-bot-rename", knex, records: botDirectoryOf(knex) });
  const { apps } = capability;
  const person = { type: "person", id: String(userId), name: "Pat" };
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Otto", color: "#1E86FC" }).returning("id");
  const definition = { home: "list", screens: { list: { content: [{ type: "button", label: "Ask", do: [{ askBot: { bot: "Otto", task: '="Look"' } }] }] } } };
  await apps.createApp(person, { name: "Asks" }, options);
  assert.deepEqual((await apps.saveDraft(person, "asks", definition, "Asks Otto", options)).errors, []);
  const botOf = async () => (await apps.get("asks", { version: "draft" }, options)).definition.screens.list.content[0].do[0].askBot.bot;
  assert.equal(await botOf(), "Otto");

  await knex("bots").where({ id: bot.id }).update({ name: "Ada" });
  assert.equal(await botOf(), "Ada");
});
