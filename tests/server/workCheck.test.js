import assert from "node:assert/strict";
import test from "node:test";
import { workGate } from "../../packages/account/src/server/workCheck.js";

// The gate a copy's work check (`mercbot.work-check`, D-338) is asked through: what it is given, and how its answer is
// read. The jobs' loop has its own test of its refusal (appsWorkCheck.integration.test.js).

const item = { kind: "job", workspaceId: "4", subjectId: "s1", userId: "7" };

test("without a copy's check, every job may start", async () => {
  assert.deepEqual(await workGate(null)(item), { ok: true });
});

test("the check is given the kind, the home, the job and its person, as strings or null", async () => {
  const asked = [];
  const gate = workGate({ mayWork: async (given) => (asked.push(given), { ok: true }) });
  assert.deepEqual(await gate({ kind: "job", workspaceId: 4, subjectId: "s1", userId: 7 }), { ok: true });
  assert.deepEqual(await gate({ kind: "job", workspaceId: "4", subjectId: "s2", userId: null }), { ok: true });
  assert.deepEqual(asked, [
    { kind: "job", workspaceId: "4", subjectId: "s1", userId: "7" },
    { kind: "job", workspaceId: "4", subjectId: "s2", userId: null }
  ]);
  assert.ok(Object.isFrozen(asked[0]), "the check can't change what the job runs with");
});

test("an answer that isn't a yes refuses, with the check's own words trimmed, or none", async () => {
  const answering = (answer) => workGate({ mayWork: async () => answer });
  assert.deepEqual(await answering({ ok: false, message: "  This home is paused.  " })(item), { ok: false, message: "This home is paused." });
  for (const answer of [undefined, null, {}, { ok: "yes" }, { ok: false, message: "  " }]) {
    assert.deepEqual(await answering(answer)(item), { ok: false, message: null }, JSON.stringify(answer));
  }
});

test("a job, a date field's reminder and a layer's turn are asked about, with their kind", async () => {
  const asked = [];
  const gate = workGate({ mayWork: async (given) => (asked.push(given.kind), { ok: true }) });
  for (const kind of ["job", "reminder", "layer-sync"]) assert.deepEqual(await gate({ kind, workspaceId: "4", subjectId: "1" }), { ok: true });
  assert.deepEqual(asked, ["job", "reminder", "layer-sync"]);
});

test("no other kind of work is asked about", async () => {
  await assert.rejects(workGate(null)({ kind: "mail", workspaceId: "4", subjectId: "1" }), /work check kind "mail"/u);
});
