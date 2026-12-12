import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// A task queued for a bot (apps.js queueTask, D-15) keeps at most 200 characters of its title and 8,000 of its prompt.

test("a queued task keeps the first 200 characters of its title and 8,000 of its prompt", async (context) => {
  const home = await appsHome(context, { slug: "apps-task-len" });
  const [bot] = await home.knex("bots").insert({ made_by: home.userId, workspace_id: home.workspaceId, name: "Tess", color: "#1E86FC" }).returning("id");
  const title = `${"t".repeat(200)}${"x".repeat(100)}`;
  const prompt = `${"p".repeat(8000)}${"y".repeat(1000)}`;
  const id = await home.apps.apps.queueTask({ kind: "handoff", botId: String(bot.id), userId: home.userId, title, prompt }, home.options);
  const row = await home.knex("app_jobs").where({ id }).first("title", "prompt");
  assert.deepEqual(row, { title: "t".repeat(200), prompt: "p".repeat(8000) });
});
