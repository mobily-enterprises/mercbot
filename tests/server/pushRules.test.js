import assert from "node:assert/strict";
import test from "node:test";
import { pushKeysOf, withPushKeys } from "../../packages/account/src/server/pushKeys.js";
import { WITHOUT_TEXT, noteText } from "../../packages/bots/src/server/pushSweep.js";
import { pushRecipients } from "../../packages/bots/src/server/records/pushQueueRepository.js";

// The rules of people's notifications (D-133, D-262) that need no database: the server's keys, which push-core sends
// with, who a chat's new messages notify and as what, and the words a notification shows. Quiet hours are push-core's.

test("the server's push keys come from its secret, the same every time, and there are none without one", () => {
  assert.equal(pushKeysOf(""), null);
  assert.equal(pushKeysOf(undefined), null);
  const keys = pushKeysOf("a-secret");
  assert.deepEqual(pushKeysOf("a-secret"), keys, "every server and every start has the same keys");
  assert.notEqual(pushKeysOf("another").publicKey, keys.publicKey);
  assert.equal(Buffer.from(keys.publicKey, "base64url").length, 65, "an uncompressed P-256 point, as browsers take it");
  assert.equal(Buffer.from(keys.privateKey, "base64url").length, 32);
  // The key every subscription since D-133 was made with: it never changes, or those subscriptions stop.
  assert.equal(keys.publicKey, "BA_musurpKzTHfpZCKEpIyiCdaKR2-f5A7Pq_tGO_UzbTCqzv5B1h4mSv9CwqYwzec1nDCejT-YCkHR6MNdKXvs");
});

test("push-core's web push settings are made from the secret, unless the copy sets its own", () => {
  const { publicKey, privateKey } = pushKeysOf("a-secret");
  assert.deepEqual(withPushKeys({ MERCBOT_PUSH_SECRET: "a-secret", APP_PUBLIC_URL: "https://chat.example.test" }), {
    MERCBOT_PUSH_SECRET: "a-secret",
    APP_PUBLIC_URL: "https://chat.example.test",
    PUSH_VAPID_PUBLIC_KEY: publicKey,
    PUSH_VAPID_PRIVATE_KEY: privateKey,
    PUSH_VAPID_SUBJECT: "https://chat.example.test"
  });
  assert.equal(withPushKeys({ MERCBOT_PUSH_SECRET: "a-secret", APP_PUBLIC_URL: "http://localhost:3000" }).PUSH_VAPID_SUBJECT,
    "mailto:notifications@mercbot.invalid", "a subject is https or mailto");
  const own = { MERCBOT_PUSH_SECRET: "a-secret", PUSH_VAPID_SUBJECT: "mailto:me@example.test" };
  assert.deepEqual(withPushKeys(own), own, "a copy's own settings are its own, all of them");
  assert.deepEqual(withPushKeys({ APP_ENV: "test" }), { APP_ENV: "test" }, "without the secret, web push stays off");
});

const people = (...ids) => ids.map((userId) => ({ userId, muted: false }));

test("in a chat of one person a new message notifies them, as a result, a wait or a message", () => {
  const ann = people("1");
  assert.deepEqual(pushRecipients([{ role: "bot", kind: "text" }], ann, { work: "chat", personId: "1" }), [{ userId: "1", kind: "messages" }]);
  assert.deepEqual(pushRecipients([{ role: "bot", kind: "text" }], ann, { work: "background", personId: "1" }), [{ userId: "1", kind: "results" }]);
  for (const kind of ["choice", "draft", "email", "connect", "approval"]) {
    assert.deepEqual(pushRecipients([{ role: "bot", kind }, { role: "bot", kind: "text" }], ann, { work: "background", personId: "1" }), [
      { userId: "1", kind: "waiting" }
    ], kind);
  }
  assert.deepEqual(pushRecipients([{ role: "system", kind: "text" }], ann, { work: "chat", personId: "1" }), [], "Mercbot's own lines notify nobody");
  assert.deepEqual(pushRecipients([{ role: "user", kind: "text", authorUserId: "1" }], ann, { work: "chat", personId: "1" }), [], "nor its author");
  assert.deepEqual(pushRecipients([{ role: "bot", kind: "text" }], [{ userId: "1", muted: true }], { work: "chat", personId: "1" }), [], "nor a muted chat");
});

test("in a chat of several people only those a message is for are notified: the mentioned, and the person a bot works for", () => {
  const room = people("1", "2", "3");
  assert.deepEqual(pushRecipients([{ role: "user", kind: "text", authorUserId: "1" }], room, { work: "chat", personId: "1" }), []);
  const mention = { role: "user", kind: "text", authorUserId: "1", body: { mentionedPeople: [{ id: 2 }, { id: 1 }] } };
  assert.deepEqual(pushRecipients([mention], room, { work: "chat", personId: "1" }), [{ userId: "2", kind: "messages" }]);
  assert.deepEqual(pushRecipients([{ role: "bot", kind: "text" }], room, { work: "background", personId: "3" }), [{ userId: "3", kind: "results" }]);
  assert.deepEqual(pushRecipients([{ role: "bot", kind: "text" }], room, { work: "chat", personId: null }), [], "a bot's post for nobody in particular");
  const pair = people("1", "2");
  assert.deepEqual(pushRecipients([{ role: "user", kind: "text", authorUserId: "1" }], pair, { work: "chat", personId: "1" }), [], "a room of two");
  assert.deepEqual(pushRecipients([{ role: "user", kind: "text", authorUserId: "1" }], pair, { work: "chat", personId: "1", direct: true }), [
    { userId: "2", kind: "messages" }
  ], "two people's direct chat notifies the other, whatever is said");
});

test("a notification's words are the message's, on one line and short", () => {
  assert.equal(noteText({ body: { text: "  Rain\n\ntomorrow  " } }), "Rain tomorrow");
  assert.equal(noteText({ body: { question: "Which one?" } }), "Which one?");
  assert.equal(noteText({ body: {} }), "");
  assert.equal(noteText({ body: null }), "");
  assert.equal(noteText({ body: { text: "word ".repeat(100) } }), `${"word ".repeat(32).trim()}…`, "cut at a word, within 160 characters");
});

// A message keeps its mentions as markers and the names on itself (D-114); a notification reads them as names.
test("a notification names a person a message mentions by the name kept on it", () => {
  const body = { text: "<@person:19> Also, can you pick up the bread…", mentionedPeople: [{ id: "19", name: "Sam" }] };
  assert.equal(noteText({ body }), "@Sam Also, can you pick up the bread…");
});

test("a notification reads a mention of someone not named on the message as @someone", () => {
  const body = { text: "<@person:19> and <@person:7>, see this", mentionedPeople: [{ id: "19", name: "Sam" }] };
  assert.equal(noteText({ body }), "@Sam and @someone, see this");
});

test("a notification's 160 characters are counted after the names are put in", () => {
  const body = { text: `<@person:19> ${"word ".repeat(40)}`, mentionedPeople: [{ id: "19", name: "Sam" }] };
  assert.equal(noteText({ body }), `@Sam ${"word ".repeat(30)}word…`);
});

// With the text hidden, a notification still says what it is: a result from a routine or a watch (both post as
// background work), a card waiting for the person's answer, or a message.
test("a notification whose text is hidden says what kind it is: a routine's or watch's result, a wait for an answer, or a message", () => {
  assert.deepEqual(WITHOUT_TEXT, { results: "New result from a routine or watch", waiting: "Waiting for your answer", messages: "New message" });
});
