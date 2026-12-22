import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";

// The Builder reads its guide in the reply that builds (D-190): this reply has.
const READ_GUIDE = new Set(["Building apps"]);

// An app the Builder makes records who it was made for (the turn's person) and the bot that made it, so only that
// person's drafts float as their bubbles (appBubbles.js isOwnDraft); the model never says who.
test("an app the Builder makes records the person it was made for and the Builder", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = botDirectoryOf(knex);
  const home = await appsHome(cleanup, { slug: "draft-maker", knex, records });
  const { apps, userId, workspaceId, options: call } = home;
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Builder", color: "#1E86FC" }).returning("id");
  cleanup.after(() => knex("bots").where({ id: bot.id }).del());
  const builder = buildAppTools({
    apps, directory: records.directory, call, botId: bot.id, chatBotId: null, userId, isBuilder: true, skillsRead: READ_GUIDE, after: [], attempted: [], via: null
  });

  // A model that names someone else is not listened to.
  const made = await builder.appCreate.execute({ name: "Menu", madeByUserId: "999999", madeByBotId: "999999" }, {});
  assert.deepEqual(made, { status: "created", slug: "menu" });
  const { apps: list } = await apps.apps.list({ withPins: false, kind: "app" }, call);
  const menu = list.find((app) => app.slug === "menu");
  assert.deepEqual(
    { kind: menu.kind, madeByUserId: menu.madeByUserId, madeByBotId: menu.madeByBotId },
    { kind: "app", madeByUserId: String(userId), madeByBotId: String(bot.id) }
  );
});
