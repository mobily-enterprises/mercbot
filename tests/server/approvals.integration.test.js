import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createApprovals } from "../../packages/bots/src/server/approvals.js";
import { startBotRecords } from "../support/botRecords.mjs";
import { seedHome } from "../support/surfaceKit.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A person's approval rules are their own in the home (D-112, ownership `workspace_user`): changing or deleting one
// looks it up among the caller's own rules first, so someone else's rule is a rule that isn't there, whatever is sent
// with it. Against the disposable test database.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const RULE_NOT_FOUND = Object.freeze({
  statusCode: 404,
  code: "bots_rule_not_found",
  message: "That rule isn't there any more: it may have been deleted in another tab."
});

test("another person's rule is not found when changed or deleted, and stays as it was", async (context) => {
  const records = await startBotRecords(knex, context);
  const { as } = await seedHome(knex, context);
  const approvals = createApprovals({ policies: records.policies, match: async () => [] });
  const { rules: [annas] } = await approvals.addRule({ action: "send an email", behaviour: "ask" }, as("anna"));

  // Ben, in the same home, names Anna's rule: a change that would be kept, and ones that would be refused as input.
  for (const change of [{ action: "send anything", behaviour: "allow" }, { action: "" }, { action: "send", behaviour: "sometimes" }]) {
    await assert.rejects(approvals.updateRule(annas.id, change, as("ben")), RULE_NOT_FOUND, JSON.stringify(change));
  }
  await assert.rejects(approvals.deleteRule(annas.id, as("ben")), RULE_NOT_FOUND);
  await assert.rejects(approvals.updateRule("1; drop", { action: "" }, as("anna")), RULE_NOT_FOUND, "an id that's no rule");
  assert.deepEqual((await approvals.policy(as("anna"))).rules, [{ id: annas.id, action: "send an email", behaviour: "ask" }], "Anna's rule is as it was");
  assert.deepEqual((await approvals.policy(as("ben"))).rules, [], "Ben has none");

  // Anna's own: an empty action is refused as input, then she deletes it, and deleting it again finds nothing.
  await assert.rejects(approvals.updateRule(annas.id, { action: "" }, as("anna")), { statusCode: 400, code: "bots_rule_action_missing" });
  assert.deepEqual((await approvals.deleteRule(annas.id, as("anna"))).rules, []);
  await assert.rejects(approvals.deleteRule(annas.id, as("anna")), RULE_NOT_FOUND);
});
