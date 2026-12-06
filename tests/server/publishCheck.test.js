import assert from "node:assert/strict";
import test from "node:test";
import { publishGate } from "../../packages/account/src/server/publishCheck.js";

// The gate a copy's publish check (`mercbot.publish-check`, D-267) is asked through: what it is given, and how its answer
// is read. The webhooks, the calendars' notices and the websites each have their own test of its refusal.

const item = { kind: "webhook", workspaceId: "4", subjectId: "9" };

test("without a copy's check, everything is allowed and nothing is asked", async () => {
  assert.deepEqual(await publishGate(null)(item), { ok: true });
  assert.deepEqual(await publishGate(undefined)({ kind: "publish", workspaceId: "4", subjectId: "2", path: "/files/bot/Pages/a.html", userId: "7" }), { ok: true });
});

test("the check is given the kind, the home, what it is about, a page's path and the person, as strings or null", async () => {
  const asked = [];
  const gate = publishGate({ mayPublish: async (given) => (asked.push(given), { ok: true }) });
  assert.deepEqual(await gate({ kind: "publish", workspaceId: 4, subjectId: 2, path: "/files/bot/Pages/a.html", userId: 7 }), { ok: true });
  assert.deepEqual(await gate({ kind: "layer-notice", workspaceId: "4", subjectId: "cal-1" }), { ok: true });
  assert.deepEqual(asked, [
    { kind: "publish", workspaceId: "4", subjectId: "2", path: "/files/bot/Pages/a.html", userId: "7" },
    { kind: "layer-notice", workspaceId: "4", subjectId: "cal-1", path: null, userId: null }
  ]);
  assert.ok(Object.isFrozen(asked[0]), "the check can't change what others are told");
});

test("a refusal carries the check's own words, trimmed, or none", async () => {
  const answering = (answer) => publishGate({ mayPublish: async () => answer });
  assert.deepEqual(await answering({ ok: false, message: "  This home was taken down.  " })(item), { ok: false, message: "This home was taken down." });
  assert.deepEqual(await answering({ ok: false })(item), { ok: false, message: null });
  assert.deepEqual(await answering({ ok: false, message: "   " })(item), { ok: false, message: null });
});

test("an answer that isn't a yes is a refusal: nothing goes out that the check didn't allow", async () => {
  for (const answer of [undefined, null, {}, { ok: "yes" }, { ok: 1 }, true]) {
    assert.deepEqual(await publishGate({ mayPublish: async () => answer })(item), { ok: false, message: null }, JSON.stringify(answer));
  }
});

test("a check that fails throws its failure to the caller, which answers it as the server's own", async () => {
  const lost = new Error("restrictions unreachable");
  await assert.rejects(publishGate({ mayPublish: async () => { throw lost; } })(item), (error) => error === lost);
});

test("only the three kinds are asked", async () => {
  await assert.rejects(publishGate(null)({ kind: "share", workspaceId: "4", subjectId: "1" }), /publish check kind "share"/u);
});
