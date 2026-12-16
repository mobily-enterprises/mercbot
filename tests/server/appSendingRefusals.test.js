import assert from "node:assert/strict";
import test from "node:test";
import { createAppSending } from "../../packages/apps/src/server/appSending.js";

// What an app sends without a button press (D-137), refused before anything goes: an email goes to 1 to 10 valid
// addresses with a subject of up to 300 characters and a text of up to 20,000; a notice is 1 to 1,000 characters to 1
// to 20 people of the home. A refused send reaches no one and counts nothing today, nor does one past a daily limit.

const APP = Object.freeze({ id: "5", name: "Sign-ups", sending: { notify: true, email: true, account: "box-1", daily: 50 } });
const MEMBERS = Array.from({ length: 21 }, (_, index) => String(index + 1));
const at = (count) => Array.from({ length: count }, (_, index) => `p${index}@example.test`);

/**
 * The sending parts over stand-ins at their edges: what was sent, every call to the day's counts, and each write to
 * them. `stored` are today's counts already kept, `{ what, count }`, which a lock reads.
 */
function sendingParts(stored = []) {
  const sent = [];
  const counts = [];
  const writes = [];
  const rows = stored.map((row, index) => ({ id: String(index + 1), ...row }));
  const named = (filters) => [filters.what ?? filters.whats].flat();
  const countsHandle = {
    withTransaction: (_options, work) => work({}),
    lockWhere: async (...args) => (counts.push(["lockWhere", ...args]), rows.filter((row) => named(args[0]).includes(row.what))),
    create: async (...args) => (counts.push(["create", ...args]), writes.push(["create", args[0]])),
    createMany: async (...args) => (counts.push(["createMany", ...args]), writes.push(["createMany", args[0]])),
    patch: async (...args) => (counts.push(["patch", ...args]), writes.push(["patch", args[0], args[1]])),
    patchMany: async (...args) => (counts.push(["patchMany", ...args]), writes.push(["patchMany", args[0]])),
    queryAll: async () => []
  };
  const resources = { apps: {}, appSendCounts: countsHandle, auditEvents: { create: async () => {} } };
  const connected = () => ({
    members: async () => MEMBERS,
    managers: async () => ["1"],
    sendEmail: async (_call, message) => sent.push({ email: message }),
    notifyMembers: async (_call, message) => sent.push({ notice: message })
  });
  const sending = createAppSending({ resources, connected, homeBots: async () => [], homeZone: { today: async () => "2026-12-12" } });
  const ctx = { options: { context: { workspaceId: "3" } }, actor: { type: "script", id: "9", name: "Thanks" }, via: { kind: "app", appId: APP.id } };
  return { sending, sent, counts, writes, ctx };
}

const EMAIL_TO = "An email goes to 1 to 10 valid addresses.";
const EMAIL_PARTS = "An email has a subject (up to 300 characters) and a text (up to 20,000).";
const NOTICE_TEXT = "A notice is 1 to 1,000 characters.";
const NOTICE_TO = "A notice goes to someone in the home (by id), up to 20 of them, or to \"owners\".";
const EMAIL = { to: "pat@example.test", subject: "Hello", text: "See you there." };

const REFUSED = [
  ["an email to no address", "email", { ...EMAIL, to: [] }, EMAIL_TO],
  ["an email to 11 addresses", "email", { ...EMAIL, to: at(11) }, EMAIL_TO],
  ["an email to something that isn't an address", "email", { ...EMAIL, to: ["pat@example.test", "pat at example"] }, EMAIL_TO],
  ["an email without a subject", "email", { ...EMAIL, subject: "  " }, EMAIL_PARTS],
  ["an email with a subject of 301 characters", "email", { ...EMAIL, subject: "s".repeat(301) }, EMAIL_PARTS],
  ["an email without a text", "email", { ...EMAIL, text: " \n" }, EMAIL_PARTS],
  ["an email with a text of 20,001 characters", "email", { ...EMAIL, text: "t".repeat(20001) }, EMAIL_PARTS],
  ["a notice without a text", "notify", { to: "1", text: " " }, NOTICE_TEXT],
  ["a notice of 1,001 characters", "notify", { to: "1", text: "n".repeat(1001) }, NOTICE_TEXT],
  ["a notice to 21 people of the home", "notify", { to: MEMBERS, text: "Hi" }, NOTICE_TO]
];

for (const [what, send, input, message] of REFUSED) {
  test(`${what} is refused, sends nothing and counts nothing`, async () => {
    const { sending, sent, counts, ctx } = sendingParts();
    await assert.rejects(sending[send](ctx, APP, input), (error) => {
      assert.deepEqual({ statusCode: error.statusCode, code: error.code, message: error.message }, {
        statusCode: 409,
        code: send === "email" ? "apps_email_invalid" : "apps_notify_invalid",
        message
      });
      return true;
    });
    assert.deepEqual(sent, []);
    assert.deepEqual(counts, []);
  });
}

test("an email to 10 addresses with a subject of 300 characters and a text of 20,000 is sent", async () => {
  const { sending, sent, ctx } = sendingParts();
  const email = { to: at(10), subject: "s".repeat(300), text: "t".repeat(20000) };
  assert.deepEqual(await sending.email(ctx, APP, email), { sent: 10 });
  assert.deepEqual(sent, [{ email: { account: "box-1", ...email } }]);
});

test("a notice of 1,000 characters to 20 people of the home is sent", async () => {
  const { sending, sent, ctx } = sendingParts();
  const text = "n".repeat(1000);
  assert.deepEqual(await sending.notify(ctx, APP, { to: MEMBERS.slice(0, 20), text }), { notified: 20 });
  assert.deepEqual(sent, [{ notice: { userIds: MEMBERS.slice(0, 20), text: `From Sign-ups: ${text}` } }]);
});

test("a public form's email past the app's daily limit is refused 429 and counts nothing against its address", async () => {
  const { sending, sent, writes, ctx } = sendingParts([{ what: "email", count: 50 }]);
  await assert.rejects(sending.email(ctx, APP, EMAIL, { visitor: true }), (error) => {
    assert.deepEqual({ statusCode: error.statusCode, code: error.code, message: error.message }, {
      statusCode: 429,
      code: "apps_send_limit",
      message: "This app has sent its 50 emails for today."
    });
    return true;
  });
  assert.deepEqual(sent, []);
  assert.deepEqual(writes, []);
});

test("a public form's email to an address past its 3 a day is refused 429 and counts nothing against the others", async () => {
  const { sending, sent, writes, ctx } = sendingParts([{ what: "to:sam@example.test", count: 3 }]);
  await assert.rejects(sending.email(ctx, APP, { ...EMAIL, to: ["pat@example.test", "sam@example.test"] }, { visitor: true }), (error) => {
    assert.deepEqual({ statusCode: error.statusCode, code: error.code, message: error.message }, {
      statusCode: 429,
      code: "apps_send_limit",
      message: "This form has emailed sam@example.test 3 times today."
    });
    return true;
  });
  assert.deepEqual(sent, []);
  assert.deepEqual(writes, []);
});
