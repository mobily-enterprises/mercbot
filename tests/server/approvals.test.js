import assert from "node:assert/strict";
import test from "node:test";
import { createApprovals } from "../../packages/bots/src/server/approvals.js";

// A stand-in for the person's policy (records.policies), enough for decide().
const fakePolicies = ({ autoReview = true, rules = [] }) => ({ policy: async () => ({ autoReview, rules }) });
// decide() reads the policy of the call's person; the stand-in has only one.
const call = { context: {} };

const rule = (id, behaviour) => ({ id, action: `rule ${id}`, behaviour });
const matchAll = async (rules) => rules;
const matchNone = async () => [];

test("auto-review asks before writes when no rule applies", async () => {
  const approvals = createApprovals({ policies: fakePolicies({}), match: matchNone });
  assert.equal(await approvals.decide("submit the form", {}, call), "ask");
});

test("with auto-review off, unmatched writes are allowed", async () => {
  const approvals = createApprovals({ policies: fakePolicies({ autoReview: false }), match: matchNone });
  assert.equal(await approvals.decide("create a routine", {}, call), "allow");
});

test("a matching allow rule skips asking, and ask wins over allow", async () => {
  const allowOnly = createApprovals({ policies: fakePolicies({ rules: [rule(1, "allow")] }), match: matchAll });
  assert.equal(await allowOnly.decide("create a routine", {}, call), "allow");
  const both = createApprovals({ policies: fakePolicies({ autoReview: false, rules: [rule(1, "allow"), rule(2, "ask")] }), match: matchAll });
  assert.equal(await both.decide("create a routine", {}, call), "ask");
});

test("a strict action (a routine's send or assignment, D-94) asks even with auto-review off, unless an allow rule matches", async () => {
  const off = createApprovals({ policies: fakePolicies({ autoReview: false }), match: matchNone });
  assert.equal(await off.decide("send the Sedna message", { strict: true }, call), "ask");
  assert.equal(await off.decide("send the Sedna message", { reversible: true, strict: true }, call), "ask");
  const allowed = createApprovals({ policies: fakePolicies({ rules: [rule(1, "allow")] }), match: matchAll });
  assert.equal(await allowed.decide("send the Sedna message", { strict: true }, call), "allow");
});

test("reversible actions only ask when a rule says so", async () => {
  const unmatched = createApprovals({ policies: fakePolicies({}), match: matchNone });
  assert.equal(await unmatched.decide("create a routine", { reversible: true }, call), "allow");
  const askRule = createApprovals({ policies: fakePolicies({ rules: [rule(1, "ask")] }), match: matchAll });
  assert.equal(await askRule.decide("create a routine", { reversible: true }, call), "ask");
});

// A rule deleted in another tab is gone when this one saves its change: the refusal says so, not a bare "not found".
test("changing a rule that's no longer there is refused with why", async () => {
  // Theirs when it's looked up, gone by the time the change is saved, as when the other tab deletes it in between.
  const approvals = createApprovals({ policies: { hasRule: async () => true, updateRule: async () => false }, match: async () => [] });
  await assert.rejects(approvals.updateRule("7", { action: "send email", behaviour: "ask" }, {}), {
    statusCode: 404,
    code: "bots_rule_not_found",
    message: "That rule isn't there any more: it may have been deleted in another tab."
  });
});
