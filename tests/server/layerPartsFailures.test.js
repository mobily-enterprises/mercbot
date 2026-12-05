import assert from "node:assert/strict";
import test from "node:test";
import { createLayerParts } from "../../packages/apps/src/server/layerParts.js";

// A Calendars or Address books part's ask (D-246, D-249) says a layer's refusal in its words (422), but the server's own
// failure (a fault in the code, the database's error with its query) is never the member's to read: it goes on as the
// server's, which the route answers as an internal error and logs. And an ask whose input isn't an object asks with none.
function partsWith(answer) {
  const asked = [];
  const apps = { get: async () => ({ app: { id: "3", workspaceId: "5" }, definition: { screens: { people: { content: [{ type: "calendars" }] } } } }) };
  const scripts = { layerFor: (host) => async (op, args) => (asked.push([host, op, args]), answer()) };
  return { asked, parts: createLayerParts({ apps, scripts }) };
}
const at = (op, input) => ({ slug: "calendar", screen: "people", path: "content/0", op, input });

test("the database's own failure in a part's ask is the server's, never the member's 422 with its query", async () => {
  const failure = Object.assign(new Error('update "any_records" set "f_9" = $1 where "id" = $2 - deadlock detected'), { severity: "ERROR", routine: "DeadLockReport" });
  const { parts } = partsWith(() => {
    throw failure;
  });
  await assert.rejects(parts.ask({}, "calendars", at("sync", { id: "4" })), (error) => error === failure);
});

test("a fault in the code behind a part's ask is the server's, never the member's 422 with its words", async () => {
  const fault = new TypeError("Cannot read properties of undefined (reading 'provider')");
  const { parts } = partsWith(() => {
    throw fault;
  });
  await assert.rejects(parts.ask({}, "calendars", at("sync", { id: "4" })), (error) => error === fault);
});

test("a part's ask whose input isn't an object asks with none", async () => {
  const { asked, parts } = partsWith(() => true);
  for (const input of [null, "4", ["4"], 4]) assert.equal(await parts.ask({}, "calendars", at("unlink", input)), true);
  assert.deepEqual(asked.map(([, , args]) => args), [[""], [""], [""], [""]]);
});
