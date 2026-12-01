import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";

// D-194: a page doesn't open with a paragraph of explanation (what the app is for is its brief, what a status means its
// chip). In production (1 Dec) the Builder opened every screen with a 30-word key ("Ready = …, Drafted = …"). A short
// guiding line, as the library's templates have, is fine.
const field = (id, key, type) => ({ id, key, label: key, type, options: {}, obsolete: false });
const TABLES = [{ id: "t_posts", key: "posts", label: "Posts", obsolete: false, fields: [field("f_name", "name", "text"), field("f_status", "status", "text")] }];
const app = (first) => ({
  home: "queue",
  navigation: { items: [{ screen: "queue", label: "Queue", icon: "box" }] },
  screens: { queue: { content: [first, { type: "records", kind: "list", from: "posts", name: "post", title: "=row.name", empty: "No posts yet." }] } }
});
const KEY = "Posts for the festival, newest first. Ready = the copy is settled. Drafted = sitting in the browser tabs, waiting only for the Post button. Posted = live.";

test("a page opening with a paragraph of explanation is refused, pointing to the brief", () => {
  assert.deepEqual(checkApp(app({ type: "text", value: KEY }), TABLES), [{
    path: "screens.queue.content[0]",
    message: "a page doesn't open with an explanation: say what the app is for in its brief, and let the page start with its content."
  }]);
});

test("a short guiding line opens a page as before", () => {
  assert.deepEqual(checkApp(app({ type: "text", value: "Your shops, in the order you usually go." }), TABLES), []);
});
