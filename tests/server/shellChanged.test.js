import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/files/src/server/shell.js";

const { changedIn } = __testables;
const at = (minute) => new Date(Date.UTC(2026, 11, 2, 9, minute)).toISOString();

test("a command's changed files are the newest across the chat's, the bot's and the home's folders, at most the limit", () => {
  // The chat's folder lists newest first, as each folder does; the page the command edited in the bot's folder is newer
  // than all of them, so it is among the newest two though the chat's folder alone has more than two changes.
  const listing = {
    chat: [{ path: "/files/chat/c3", modified: at(3) }, { path: "/files/chat/c2", modified: at(2) }, { path: "/files/chat/c1", modified: at(1) }],
    bot: [{ path: "/files/bot/page.html", modified: at(9) }],
    shared: [{ path: "/files/shared/old.txt", modified: at(0) }]
  };
  assert.deepEqual(changedIn(listing, Date.parse(at(1)), 2), ["/files/bot/page.html", "/files/chat/c3"]);
});
