import assert from "node:assert/strict";
import test from "node:test";
import { createAppMessages } from "../../packages/bots/src/server/appMessages.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// What apps send without a button press (D-137), as the bots make it: a notice is the home's main bot's message in each
// person's own chat with it, as that person; an email goes from the chosen mailbox, logged instead in a test copy. Stand-ins
// for the bots' records, the home's integrations and Gmail. Whom a notice reaches, from the home's memberships, is
// appMessagesAudience.integration.test.js's.
const system = (reason) => ({ forWorkspace: (home, { actorId } = {}) => ({ reason, home, actorId }) });
const call = { context: { workspace: { id: "5" } } };

function parts({ connected = true } = {}) {
  const posted = [];
  const records = {
    directory: { homeBotFaces: async () => [{ id: "3", name: "Otto", main: true, archived: false }, { id: "4", name: "Ida", main: false }] },
    chats: {
      directsWith: async (botId, userIds) => new Map(userIds.map((userId) => [userId, `chat-${botId}-${userId}`]))
    },
    messages: { appendEach: async (posts, options) => posted.push(...posts.map((post) => ({ ...post, home: options.context.home }))) }
  };
  const integrations = {
    reachableAccounts: async () => [{ id: "9", pluginId: "gmail", label: "office@acme.example", status: connected ? "connected" : "broken" }],
    connections: { accessToken: async (id) => accessOf(`key-${id}`) }
  };
  // A person's open pages, which hear of a new message in their chat.
  const told = [];
  const notices = {
    publishMany: async (topic, news) => told.push(...news.map(({ keys, event }) => ({ topic, keys, event }))),
    publishEach: async (topic, keys, event) => told.push({ topic, keys, event })
  };
  return { posted, records, integrations, notices, told };
}

test("a notice is the main bot's message in each person's own chat with it, in their home", async () => {
  const { posted, records, integrations, notices } = parts();
  const messages = createAppMessages({ records, integrations, env: { APP_ENV: "test" }, systemContext: system, notices });
  assert.equal(await messages.notifyMembers(call, { userIds: ["7", "8"], text: "From Leave: Kim asked for Friday off" }), 2);
  assert.deepEqual(posted.map((entry) => [entry.chatId, entry.home, entry.role, entry.authorBotId, entry.body.text]), [
    ["chat-3-7", "5", "bot", "3", "From Leave: Kim asked for Friday off"],
    ["chat-3-8", "5", "bot", "3", "From Leave: Kim asked for Friday off"]
  ]);
});

// D-137: a notice is unread for its person and their open pages hear of it at once, as any bot's message in their chat.
test("a notice reaches each person's open pages as news of their own chat with the main bot", async () => {
  const { records, integrations, notices, told } = parts();
  const messages = createAppMessages({ records, integrations, env: { APP_ENV: "test" }, systemContext: system, notices });
  await messages.notifyMembers(call, { userIds: ["7", "8"], text: "From Leave: Kim asked for Friday off" });
  assert.deepEqual(told, [
    { topic: "bots", keys: ["7"], event: { type: "messages", chatId: "chat-3-7" } },
    { topic: "bots", keys: ["8"], event: { type: "messages", chatId: "chat-3-8" } }
  ]);
});

test("a notice is refused while the home has no main bot to send it through, and nothing is posted", async () => {
  const { posted, records, integrations, notices, told } = parts();
  // The home's main bot was archived: its other bot isn't the main one.
  records.directory.homeBotFaces = async () => [{ id: "3", name: "Otto", main: true, archived: true }, { id: "4", name: "Ida", main: false }];
  const messages = createAppMessages({ records, integrations, env: { APP_ENV: "test" }, systemContext: system, notices });
  await assert.rejects(messages.notifyMembers(call, { userIds: ["7"], text: "From Leave: hello" }), {
    code: "apps_notify_no_bot",
    message: "This home has no main bot to send the notice through."
  });
  assert.deepEqual([posted, told], [[], []]);
});

test("an app may send from the home's connected Gmail, Outlook and Email mailboxes, each by its address", async () => {
  const { records } = parts();
  const asked = [];
  const integrations = {
    reachableAccounts: async (_call, { pluginIds }) => {
      asked.push(pluginIds);
      return [
        { id: 9, pluginId: "gmail", label: "office@acme.example", status: "connected" },
        { id: 10, pluginId: "outlook", label: "old@acme.example", status: "broken" },
        { id: 11, pluginId: "outlook", name: "sales@acme.example", status: "connected" },
        { id: 12, pluginId: "email", label: "desk@acme.example", status: "connected" }
      ];
    }
  };
  const messages = createAppMessages({ records, integrations, env: { APP_ENV: "test" }, systemContext: system });
  assert.deepEqual(await messages.mailboxes(call), [
    { id: "9", app: "gmail", address: "office@acme.example" },
    { id: "11", app: "outlook", address: "sales@acme.example" },
    { id: "12", app: "email", address: "desk@acme.example" }
  ]);
  assert.deepEqual(asked, [["gmail", "outlook", "email"]], "only the mail apps' accounts are asked for");
});

/** Gmail's stand-in: each send's address, key and message as it went. */
function fakeGmail(context) {
  return routeFetch(context, { "POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send": [200, { id: "m1" }] }, {
    record: ({ url, headers, body }) => ({ url, key: new Headers(headers).get("authorization"), raw: Buffer.from(JSON.parse(body).raw, "base64url").toString() })
  });
}
const mail = { account: "9", to: ["sam@example.com"], subject: "Your booking", text: "See you Friday." };

test("a test copy logs an app's email instead of sending it", async (context) => {
  const sent = fakeGmail(context);
  const info = context.mock.method(console, "info", () => {});
  const { records, integrations } = parts();
  const logged = await createAppMessages({ records, integrations, env: { APP_ENV: "test" }, systemContext: system }).sendEmail(call, mail);
  assert.deepEqual(logged, { simulated: true });
  assert.deepEqual(sent, [], "a test copy sends nothing");
  assert.deepEqual(info.mock.calls.map((entry) => entry.arguments), [[
    { appEnv: "test", kind: "email", from: "office@acme.example", to: ["sam@example.com"] },
    'Test: "Your booking" from office@acme.example to sam@example.com was logged, not sent.'
  ]], "it is logged instead");
});

test("an email from a mailbox known only by its name is logged as from that name, as the mailboxes list it", async (context) => {
  const sent = fakeGmail(context);
  const info = context.mock.method(console, "info", () => {});
  const { records } = parts();
  const integrations = { reachableAccounts: async () => [{ id: 11, pluginId: "outlook", name: "sales@acme.example", status: "connected" }] };
  const logged = await createAppMessages({ records, integrations, env: { APP_ENV: "test" }, systemContext: system }).sendEmail(call, { ...mail, account: "11" });
  assert.deepEqual(logged, { simulated: true });
  assert.deepEqual(sent, []);
  assert.deepEqual(info.mock.calls.map((entry) => entry.arguments), [[
    { appEnv: "test", kind: "email", from: "sales@acme.example", to: ["sam@example.com"] },
    'Test: "Your booking" from sales@acme.example to sam@example.com was logged, not sent.'
  ]]);
});

test("a live copy sends an app's email once, from the chosen mailbox", async (context) => {
  const sent = fakeGmail(context);
  const { records, integrations } = parts();
  assert.deepEqual(await createAppMessages({ records, integrations, env: { APP_ENV: "production" }, systemContext: system }).sendEmail(call, mail), { id: "m1" });
  assert.deepEqual(sent, [{
    url: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    key: "Bearer key-9",
    raw: "To: sam@example.com\r\nSubject: Your booking\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" +
      Buffer.from("See you Friday.").toString("base64")
  }], "through mailbox 9's own Gmail");
});

test("an app's email is refused while its mailbox isn't connected, and nothing is sent", async (context) => {
  const sent = fakeGmail(context);
  const broken = parts({ connected: false });
  await assert.rejects(
    createAppMessages({ records: broken.records, integrations: broken.integrations, env: { APP_ENV: "production" }, systemContext: system }).sendEmail(call, mail),
    { code: "apps_email_mailbox_gone", message: "The mailbox chosen for this app isn't connected any more: an owner or admin chooses another in the app's Logic tab." }
  );
  assert.deepEqual(sent, []);
});
