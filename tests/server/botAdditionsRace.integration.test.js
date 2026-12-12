import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { memberOptions, startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A bot's additions change only from the card showing them before and after (D-98), and a change made since the card
// was made is never overwritten: two cards answered at once both showed the same "before", so only the first one's
// change is written and the other is refused, plainly, by the write itself (an UPDATE that holds only while the
// additions are still what the card showed), whichever server each yes reached (D-15).

test("two cards changing a bot's additions, approved at once, change them once and refuse the other", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `ar-${stamp}`, email: `ar-${stamp}@example.com`, username: `ar${stamp}`, display_name: "Anna" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `ar-${stamp}`, name: `Race ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  const [bot] = await knex("bots").insert({ made_by: owner.id, workspace_id: home.id, name: "Ada", color: "#1E86FC", additions: "Answer in English." }).returning("id");
  const call = memberOptions({ userId: owner.id, homeId: home.id, role: "owner" });
  const approve = (additions) => ACTIONS.change_additions.run(
    { bots: records.bots, call, botId: String(bot.id), userId: String(owner.id) },
    { before: "Answer in English.", additions }
  );

  const asked = ["Answer in French.", "Answer in German."];
  const answers = await Promise.all(asked.map(approve));

  // Either may land first: one is written, the other refused.
  const refusal = "Ada's additions changed after this card was made, so they were left as they are.";
  assert.deepEqual(answers.map((answer) => answer.body.text).sort(), [refusal, "Changed Ada's additions"].sort());
  const won = answers.findIndex((answer) => answer.body.text === "Changed Ada's additions");
  assert.equal(answers[1 - won].body.detail, `${refusal} Nothing was changed.`);
  assert.equal((await knex("bots").where({ id: bot.id }).first("additions")).additions, asked[won], "the change written is the one its answer says");
});
