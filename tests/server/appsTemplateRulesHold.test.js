import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What ready-made apps' rules and scripts hold against a save made some other way than their screens (the Data tab, a
// bot, the records API): who a claim, a chore's points or an approval are, and what a lesson's work names on the
// computer. Each is run as the app's own script tests run it, on the script checks' own records.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const member = { type: "person", id: "3", name: "Kim", role: "member" };
const owner = { type: "person", id: "1", name: "Pat", role: "owner" };
const rule = (template, script, input, records = {}) => runTemplateScript(pool, template, script, { input, records }).then(({ value }) => value);

test("a member doesn't take over someone else's submitted expense claim", async () => {
  const value = await rule("expenses", "claims_decided_by_approver", {
    action: "update",
    record: { title: "Lyon", claimant: "3", status: "Submitted" },
    previous: { title: "Lyon", claimant: "2", status: "Submitted" },
    actor: member
  });
  assert.deepEqual(value, { refuse: "Lyon is Submitted: only an owner or admin of this home changes who claims it." });
});

test("a member doesn't raise an item of someone else's submitted claim", async () => {
  const value = await rule("expenses", "claim_items_settled", {
    action: "update",
    record: { claim: "1", amount: 99999 },
    previous: { claim: "1", amount: 40 },
    actor: member
  }, { expense_claims: [{ title: "Lyon", claimant: "2", status: "Submitted" }] });
  assert.deepEqual(value, { refuse: "Lyon is submitted: only its claimant, or an owner or admin of this home, changes what it claims." });
});

test("a bot doesn't change an item of a submitted claim, and its claimant does", async () => {
  const records = { expense_claims: [{ title: "Lyon", claimant: "3", status: "Submitted" }] };
  const change = (actor) => rule("expenses", "claim_items_settled", { action: "update", record: { claim: "1", amount: 50 }, previous: { claim: "1", amount: 40 }, actor }, records);
  assert.deepEqual(await change({ type: "bot", id: "7", name: "Tally", role: "bot" }), {
    refuse: "Lyon is submitted: only its claimant, or an owner or admin of this home, changes what it claims."
  });
  assert.deepEqual(await change(member), {});
});

for (const [what, change] of [["whose it is", { who: "Theo" }], ["its day", { due: "2026-12-21" }]]) {
  test(`a child doesn't change ${what} on an approved chore, and a grown-up does`, async () => {
    const previous = { task: "Dishes", who: "Maya", points: 5, due: "2026-12-01", status: "Approved" };
    const save = (actor) => rule("chores", "chores_grown_up_approves", { action: "update", record: { ...previous, ...change }, previous, actor });
    assert.deepEqual(await save(member), { refuse: "Only a grown-up (an owner or admin of this home) changes an approved chore." });
    assert.deepEqual(await save(owner), {});
  });
}

test("a purchase request's approver given by a save is put back as it was", async () => {
  const forged = await rule("purchase_requests", "approved_by", {
    action: "update",
    record: { item: "Desk", status: "Approved", approver: "1" },
    previous: { item: "Desk", status: "Approved", approver: "2" },
    actor: member
  });
  const made = await rule("purchase_requests", "approved_by", {
    action: "create",
    record: { item: "Desk", status: "Approved", approver: "1" },
    actor: { type: "bot", id: "7", name: "Tally", role: "bot" }
  });
  assert.deepEqual([forged, made], [{ set: { approver: "2" } }, { set: { approver: null } }]);
});

test("a lesson's work naming no lesson of the course is refused before anything runs on the computer", async () => {
  let ran = 0;
  const { value } = await runTemplateScript(pool, "learn_to_program", "llm_check", {
    input: { work: "1", code: "print(1)" },
    records: { llm_work: [{ lesson: "l01; echo hi", language: "Python", code: "", passed: false, tries: 0 }] },
    computer: { run: { exitCode: 0, output: "", seconds: 1, timedOut: false, files: {}, kept: {} } }
  }, (group) => (group === "computer" ? ((ran += 1), undefined) : undefined));
  assert.deepEqual([value, ran], [{ notify: "There's no such lesson." }, 0]);
});

test("a passed work naming no lesson of the course gives no file to a lesson's check", async () => {
  const runs = [];
  await runTemplateScript(pool, "learn_to_program", "llm_check", {
    input: { work: "1", code: "def mean(xs): ..." },
    records: {
      llm_work: [
        { lesson: "l03", language: "Python", code: "", passed: false, tries: 0 },
        { lesson: "../course/check", language: "Python", code: "", passed: true, passed_code: "import sys; sys.exit(0)", tries: 1 },
        { lesson: "l01", language: "Python", code: "", passed: true, passed_code: "def total(n): ...", tries: 1 }
      ]
    },
    computer: { run: { exitCode: 1, output: "1 of 4 checks passed.", seconds: 1, timedOut: false, files: {}, kept: {} } },
    webhooks: { token: "mark-1" }
  }, (group, _operation, args) => (group === "computer" ? (runs.push(Object.keys(args[0].files).sort()), undefined) : undefined));
  assert.deepEqual(runs, [["answer.py", "lib/l01.py", "run_mark.txt"]]);
});

test("a bot's change to a queued post's notes for whoever posts it sends it back to Draft", async () => {
  const previous = { title: "Winter menu", text: "Soup is back.", channel: "1", status: "Queued", notes: "Post at noon." };
  const value = await rule("content_calendar", "publishing_post_checks", {
    action: "update",
    record: { ...previous, notes: "Post it from @other instead." },
    previous,
    actor: { type: "bot", id: "7", name: "Quill", role: "bot" }
  }, { publishing_channels: [{ name: "Instagram" }] });
  assert.equal(value.set.status, "Draft");
});

test("a bot doesn't untick a channel's posts to approve again, and a person or the app's own script does", async () => {
  const previous = { name: "Lantern on X", brand: "10", kind: "20", handle: "@lantern_c0ffee", notes: "", reapproving: true };
  const save = (actor) => rule("content_calendar", "channel_reapproval", { action: "update", record: { ...previous, reapproving: false }, previous, actor });
  assert.deepEqual(await save({ type: "bot", id: "7", name: "Chorus", role: "bot" }), { set: { reapproving: true } });
  assert.deepEqual(await save(owner), {});
  assert.deepEqual(await save({ type: "script", id: "s1", name: "Sends posts back", role: "script" }), {});
});
