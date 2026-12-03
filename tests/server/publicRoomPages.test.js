import assert from "node:assert/strict";
import test from "node:test";
import { roomsToVisit } from "../../packages/bots/src/server/records/publicRoomRepository.js";
import { requestContextOptions } from "../support/requestContextOptions.mjs";

// A page of the public rooms a person isn't in (publicRoomRepository.js) is read in two steps: the page's ids, then its
// rooms. A room deleted between the two leaves the page without it, never the paging.

/** A query builder whose every step chains and whose limit answers `rows`, as the scoped query's would. */
function builder(rows) {
  const query = new Proxy({}, { get: (_target, step) => (step === "limit" ? async () => rows : () => query) });
  return query;
}

/** The two handles as the read uses them: the page's ids are `ids`, and of their rooms only `left` are still there. */
function handles(ids, left) {
  const conversations = {
    column: (field) => field,
    scopedQuery: async () => ({ query: builder(ids.map((id) => ({ id }))) }),
    queryAll: async () => left.map((id) => ({ id, kind: "public", title: `Room ${id}` }))
  };
  const chatPeople = { joinSource: async () => ({ query: builder([]), column: (field) => field }) };
  return [conversations, chatPeople];
}

const pat = requestContextOptions({ user: { id: "7" }, workspace: { id: "3", slug: "home-3" }, membership: { roleSid: "member" } });

test("a page whose rooms all went between its two reads answers none, and the page after the ids it read", async () => {
  const ids = Array.from({ length: 101 }, (_, index) => String(400 - index));
  const page = await roomsToVisit(...handles(ids, []))(pat);
  assert.deepEqual(page, { chats: [], next: "301" });
});

test("a page whose last room went between its two reads still goes on from the last id it read", async () => {
  const ids = Array.from({ length: 101 }, (_, index) => String(400 - index));
  const page = await roomsToVisit(...handles(ids, ids.slice(0, 99)))(pat);
  assert.deepEqual([page.chats.length, page.next], [99, "301"]);
});
