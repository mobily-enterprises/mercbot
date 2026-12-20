import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createPushSweep } from "../../packages/bots/src/server/pushSweep.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// People's notifications about their chats (D-133, D-262) on the disposable test database: a chat's new message queues
// one notification per person it concerns, sent after 15 seconds only if still unread, folded with the person's others
// for that chat, and handed to push-core (a stand-in here, which answers what it did) with its kind, words, link, group
// and unread count; and the work stays a fixed number of queries however many people and notifications there are.
// push-core's own tests prove what it does with them: people's settings, quiet hours, devices and sending.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** People of their own (Anna, Ben and `extra` more) in a home of their own with a bot, cleaned up after the test. */
async function home(context, extra = 0) {
  const names = ["Anna", "Ben", ...Array.from({ length: extra }, (_, index) => `P${index}`)];
  // Made without their own cleanup: the test's rows go in the order below.
  const users = await newPeople({ knex }, names);
  const { homeId, slug } = await newHome({ knex }, users[0], { members: users.slice(1), name: "Push", slug: "push" });
  const [bot] = await knex("bots").insert({ workspace_id: homeId, made_by: users[0], name: "Chef", color: "#1E86FC" }).returning("id");
  context.after(async () => {
    await knex("push_queue").where({ workspace_id: homeId }).del();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", users).del();
  });
  return { homeId, slug, anna: users[0], ben: users[1], others: users.slice(2), botId: String(bot.id) };
}

/** A notification waiting in the queue: due now, or (`due` false) in a minute. */
const queuedNote = (homeId, userId, chatId, messageId, { kind = "messages", due = true } = {}) => ({
  workspace_id: homeId,
  user_id: userId,
  chat_id: chatId,
  kind,
  message_id: messageId,
  send_after: knex.raw(due ? "now() - interval '1 second'" : "now() + interval '1 minute'")
});

/**
 * The bots' records with the sweep built over them, and push-core's stand-in: it keeps each notification it is handed
 * (`sent`) and answers as push-core does, here one device for each: skipped when `skipping` names the person, forgotten as
 * gone when `goneFor` does, else sent to.
 */
async function startSweep(context, homeSlug, slugs = new Map()) {
  const { records, systemContext } = await startChatRecords(knex, context);
  const sent = [];
  const homeReads = [];
  const skipping = new Set();
  const goneFor = new Set();
  const handed = [];
  // How many of the next calls push-core fails, as when it can't read people's devices (its database unreachable).
  const failing = { next: 0 };
  const sweep = createPushSweep({
    records,
    // JSKIT's homes repository, as the sweep uses it: every home's address is `homeSlug`'s, or its own when it has one.
    workspaces: {
      listByIds: async (ids) => {
        homeReads.push(ids);
        return ids.map((id) => ({ id: String(id), slug: slugs.get(String(id)) || homeSlug }));
      }
    },
    push: {
      sendEach: async (notifications) => {
        if (failing.next > 0) {
          failing.next -= 1;
          throw new Error("push-core couldn't read people's devices");
        }
        handed.push(notifications.length);
        sent.push(...notifications);
        const skipped = notifications.filter((note) => skipping.has(note.userIds[0])).length;
        const gone = notifications.filter((note) => goneFor.has(note.userIds[0])).length;
        return { devices: notifications.length, sent: notifications.length - skipped - gone, gone, failed: 0, skipped, logged: 0 };
      }
    },
    systemContext
  });
  const due = () => knex("push_queue").update({ send_after: knex.raw("now() - interval '1 second'") });
  return { records, sweep, sent, due, homeReads, skipping, goneFor, handed, failing };
}

/** What the sweep answers when push-core sent `sent`, skipped `skipped` and found `gone` devices gone. */
const swept = (sent, skipped = 0, gone = 0) => ({ sent, gone, skipped });

/** Runs `work` with the server's clock held at `at` (the queue's times are taken from it), then lets it go again. */
async function heldAt(context, at, work) {
  context.mock.timers.enable({ apis: ["Date"], now: at });
  try {
    return await work();
  } finally {
    context.mock.timers.reset();
  }
}

test("a chat's new message notifies the people it concerns after 15 seconds, if they haven't read it, through push-core", async (context) => {
  const { homeId, slug, anna, ben, botId } = await home(context);
  const { records, sweep, sent, due, skipping } = await startSweep(context, slug);
  const asAnna = memberOptions({ userId: anna, homeId });
  const asBen = memberOptions({ userId: ben, homeId });
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [botId] });
  const say = (text, mention = true) => records.messages.append(plans.id, [{
    role: "user",
    kind: "text",
    body: { text, ...(mention ? { mentionedPeople: [{ id: Number(ben), name: "Ben" }] } : {}) }
  }], asAnna);
  const queued = () => knex("push_queue").where({ workspace_id: homeId }).select("user_id", "kind", "message_id", "send_after");

  await say("Nobody in particular", false);
  assert.deepEqual(await queued(), [], "in a chat of several, a message for nobody notifies nobody");
  // Anna and Ben's direct chat: whatever Anna says notifies Ben.
  const pair = await seedChat(knex, { homeId, kind: "private", people: [anna, ben] });
  const [low, high] = [anna, ben].sort((a, b) => Number(a) - Number(b));
  await knex("conversations").where({ id: pair.id }).update({ direct_user_id: low, direct_person_id: high });
  await records.messages.append(pair.id, [{ role: "user", kind: "text", body: { text: "Lunch?" } }], asAnna);
  assert.deepEqual((await queued()).map((row) => [String(row.user_id), row.kind]), [[ben, "messages"]]);
  await records.messages.append(pair.id, [{ role: "user", kind: "text", body: { text: "Sure" } }], asBen);
  await due();
  assert.deepEqual(await sweep.sweepOnce(), swept(2));
  // Each is named after the other person, whichever of the pair has the lower id.
  assert.deepEqual(sent.splice(0).map((note) => [note.userIds[0], note.title]).sort(), [[anna, "Ben"], [ben, "Anna"]].sort());
  await records.chats.markRead(pair.id, null, asBen);
  await records.chats.markRead(pair.id, null, asAnna);
  // Its time is taken when the message is posted (the server's clock, held here), 15 seconds on.
  const postedAt = Date.now();
  const [first] = await heldAt(context, postedAt, () => say("Oak or pine, @Ben?"));
  const [waiting] = await queued();
  assert.deepEqual([String(waiting.user_id), waiting.kind, String(waiting.message_id), new Date(waiting.send_after).getTime()],
    [ben, "messages", first.id, postedAt + 15_000], "it waits 15 seconds from the post");
  const [second] = await say("Pine, @Ben?");
  assert.deepEqual((await queued()).map((row) => String(row.message_id)), [first.id, second.id], "queueing is one insert a message");

  assert.deepEqual(await sweep.sweepOnce(), swept(0), "nothing goes before its time");
  assert.equal((await queued()).length, 2);
  // Ben's oldest is due: it goes with the newer one folded in, about the newest message.
  await knex("push_queue").where({ message_id: first.id }).update({ send_after: knex.raw("now() - interval '1 second'") });
  assert.deepEqual(await sweep.sweepOnce(), swept(1));
  assert.deepEqual(sent.splice(0), [{
    userIds: [ben],
    kind: "messages",
    title: "Anna in Plans",
    body: "Pine, @Ben?",
    hiddenBody: "New message",
    url: `/w/${slug}?chat=${plans.id}`,
    group: `chat-${plans.id}`,
    channel: "messages",
    badge: 1
  }]);
  assert.deepEqual(await queued(), [], "sent once, the newer one with it");

  // Folded, a notification goes as its most pressing kind: a bot waiting for Ben, which push-core sends even with his
  // messages off, with its own words for a lock screen that hides the text.
  const [asked] = await say("Which wood, @Ben?");
  await knex("push_queue").where({ message_id: asked.id }).update({ kind: "waiting" });
  await say("Either, @Ben");
  await due();
  assert.deepEqual(await sweep.sweepOnce(), swept(1));
  assert.deepEqual(sent.splice(0).map(({ kind, body, hiddenBody }) => ({ kind, body, hiddenBody })),
    [{ kind: "waiting", body: "Either, @Ben", hiddenBody: "Waiting for your answer" }]);

  // Read before its time: nothing goes.
  const [read] = await say("Read this, @Ben");
  await records.chats.markRead(plans.id, read.id, asBen);
  await due();
  assert.deepEqual(await sweep.sweepOnce(), swept(0));
  await say("And this, @Ben");
  await records.chats.markRead(plans.id, null, asBen);
  await due();
  assert.deepEqual(await sweep.sweepOnce(), swept(0), "read to the chat's end, with no read point, is read");
  assert.deepEqual(await queued(), [], "a notification that didn't go is gone all the same");

  // What push-core skipped, as Ben's settings say, the sweep answers; a muted chat never notifies at all.
  skipping.add(ben);
  await say("Off, @Ben");
  await due();
  assert.deepEqual(await sweep.sweepOnce(), swept(0, 1));
  assert.equal(sent.splice(0).length, 1, "push-core had it, and skipped it");
  skipping.delete(ben);
  await records.chats.updatePlace(plans.id, { muted: true }, asBen);
  await say("Muted, @Ben");
  assert.deepEqual(await queued(), [], "a muted chat queues nothing");
});

// A bot asked by the chat's bot isn't in the chat (D-46, D-197): its notification names who asked it, as the chat does,
// under the asking bot's current name.
test("a notification of an asked bot's line names it as asked by the bot that asked it", async (context) => {
  const { homeId, slug, anna, ben, botId } = await home(context);
  const { records, sweep, sent, due } = await startSweep(context, slug);
  const [learner] = await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Learner", color: "#6A1B9A" }).returning("id");
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [botId] });
  await records.messages.append(plans.id, [{
    role: "bot",
    kind: "text",
    authorBotId: String(learner.id),
    body: { text: "I've sent it, @Ben", authorName: "Learner", askedBy: { botId, name: "Old Chef" }, mentionedPeople: [{ id: Number(ben), name: "Ben" }] }
  }], memberOptions({ userId: anna, homeId }));
  await due();
  await sweep.sweepOnce();
  assert.deepEqual(sent.map((note) => [note.userIds[0], note.title]), [[ben, "Learner, asked by Chef in Plans"]]);
});

test("queueing and sending stay a fixed number of queries however many people and notifications", async (context) => {
  const { homeId, slug, anna, ben, others, botId } = await home(context, 40);
  const { records, sweep, due } = await startSweep(context, slug);
  const asAnna = memberOptions({ userId: anna, homeId });
  const everyone = [ben, ...others];
  const small = await seedChat(knex, { homeId, kind: "private", title: "Small", people: [anna, ...everyone.slice(0, 5)], bots: [botId] });
  const large = await seedChat(knex, { homeId, kind: "private", title: "Large", people: [anna, ...everyone], bots: [botId] });
  const mentioning = (people) => [{ role: "user", kind: "text", body: { text: "Everyone", mentionedPeople: people.map((id) => ({ id: Number(id) })) } }];
  // A chat's first message marks its people unread, once: both chats have one before counting.
  for (const chat of [small, large]) await records.messages.append(chat.id, [{ role: "user", kind: "text", body: { text: "First" } }], asAnna);
  const posting = async (chat, people) => queriesDuring(knex, () => records.messages.append(chat.id, mentioning(people), asAnna));
  const [few, many] = [await posting(small, everyone.slice(0, 5)), await posting(large, everyone)];
  assert.equal(many, few, `posting to 41 people takes the queries posting to 5 does (${few})`);
  assert.equal(Number((await knex("push_queue").where({ workspace_id: homeId }).count("* as n").first()).n), 46);

  await due();
  const sending = await queriesDuring(knex, () => sweep.sweepOnce());
  await records.messages.append(small.id, mentioning(everyone.slice(0, 5)), asAnna);
  await due();
  const sendingFew = await queriesDuring(knex, () => sweep.sweepOnce());
  assert.equal(sending, sendingFew, `sending 46 takes the queries sending 5 does (${sendingFew})`);
});

test("folding takes every one of a person's notifications for the chat, however many others share the batch's people and chats", async (context) => {
  const { homeId, slug, anna, ben, botId } = await home(context);
  const { sweep, sent } = await startSweep(context, slug);
  const kitchen = await seedChat(knex, { homeId, kind: "private", title: "Kitchen", people: [anna, ben], bots: [botId] });
  const garden = await seedChat(knex, { homeId, kind: "private", title: "Garden", people: [anna, ben], bots: [botId] });
  const [older, newer, other] = await seedMessages(knex, { homeId, chatId: kitchen.id, rows: [
    { userId: anna, body: { text: "Oak?" } },
    { userId: anna, body: { text: "Pine?" } },
    { userId: anna, body: { text: "Garden" } }
  ] });
  // Ben in the garden, not due: 1,000 of them, older than anything else, beside the due people's own.
  await knex("push_queue").insert(Array.from({ length: 1000 }, () => queuedNote(homeId, ben, garden.id, other, { due: false })));
  await knex("push_queue").insert([queuedNote(homeId, ben, kitchen.id, older), queuedNote(homeId, anna, garden.id, other), queuedNote(homeId, ben, kitchen.id, newer, { due: false })]);
  await knex("chat_people").whereIn("conversation_id", [kitchen.id, garden.id]).update({ unread: true });

  // The places read for them are the due people's own: Ben's in the kitchen and Anna's in the garden.
  const placesRead = [];
  const counting = (response, query) => {
    if (/from "chat_people"/u.test(query.sql) && /"read_up_to"/u.test(query.sql)) placesRead.push(response.length);
  };
  knex.on("query-response", counting);
  try {
    assert.deepEqual(await sweep.sweepOnce(), swept(2));
  } finally {
    knex.removeListener("query-response", counting);
  }
  assert.deepEqual(placesRead, [2], "only the due people's own places are read");
  assert.deepEqual(sent.splice(0).map((note) => [note.userIds[0], note.body]).sort(), [[anna, "Garden"], [ben, "Pine?"]].sort());
  const left = await knex("push_queue").where({ workspace_id: homeId }).select("user_id", "chat_id");
  assert.equal(left.filter((entry) => String(entry.chat_id) === kitchen.id).length, 0, "Ben's newer one in the kitchen went with the older");
  assert.equal(left.length, 1000, "Ben's in the garden wait for their own time");
});

test("a sweep reads the homes it names once, and hands push-core the batch in one go", async (context) => {
  const homes = [await home(context), await home(context), await home(context)];
  const { records, sweep, sent, homeReads, handed } = await startSweep(context, homes[0].slug, new Map(homes.map((one) => [one.homeId, one.slug])));
  for (const one of homes) {
    const chat = await seedChat(knex, { homeId: one.homeId, kind: "private", title: "Plans", people: [one.anna, one.ben], bots: [one.botId] });
    await records.messages.append(chat.id, [{ role: "user", kind: "text", body: { text: "Hi", mentionedPeople: [{ id: Number(one.ben) }] } }],
      memberOptions({ userId: one.anna, homeId: one.homeId }));
  }
  await knex("push_queue").whereIn("workspace_id", homes.map((one) => one.homeId)).update({ send_after: knex.raw("now() - interval '1 second'") });
  assert.deepEqual(await sweep.sweepOnce(), swept(3));
  assert.deepEqual(sent.splice(0).map((note) => note.url.split("?")[0]).sort(), homes.map((one) => `/w/${one.slug}`).sort());
  assert.equal(homeReads.length, 1, "three homes, one read");
  assert.equal(handed.length, 1, "three notifications, one call");
});

test("a sweep sends everything due, however much: 250 due notifications go in one sweep, in batches, what push-core did added up", async (context) => {
  const { homeId, slug, anna, others, botId } = await home(context, 249);
  const { sweep, sent, skipping, goneFor } = await startSweep(context, slug);
  const people = [anna, ...others];
  // Among them, spread through the queue, people push-core skips and people whose devices are gone.
  for (const index of [0, 120, 240]) skipping.add(people[index]);
  for (const index of [1, 2, 130, 249]) goneFor.add(people[index]);
  const chat = await seedChat(knex, { homeId, kind: "private", title: "Everyone", people, bots: [botId] });
  const [message] = await seedMessages(knex, { homeId, chatId: chat.id, rows: [{ botId, body: { text: "Results" } }] });
  await knex("chat_people").where({ conversation_id: chat.id }).update({ unread: true });
  await knex("push_queue").insert(people.map((userId) => queuedNote(homeId, userId, chat.id, message, { kind: "results" })));
  assert.deepEqual(await sweep.sweepOnce(), swept(243, 3, 4));
  assert.equal(new Set(sent.map((note) => note.userIds[0])).size, 250);
  assert.equal(Number((await knex("push_queue").where({ workspace_id: homeId }).count("* as n").first()).n), 0, "nothing due is left for later");
});

test("a notification's unread count is the person's unread chats in its own home, as the open app counts them", async (context) => {
  const here = await home(context);
  const elsewhere = await home(context);
  const { sweep, sent } = await startSweep(context, here.slug);
  const plans = await seedChat(knex, { homeId: here.homeId, kind: "private", title: "Plans", people: [here.anna, here.ben], bots: [here.botId] });
  const [message] = await seedMessages(knex, { homeId: here.homeId, chatId: plans.id, rows: [{ userId: here.anna, body: { text: "Hi" } }] });
  // Ben has unread chats in another home too: they're that home's, not this one's.
  await knex("workspace_memberships").insert({ workspace_id: elsewhere.homeId, user_id: here.ben, role_sid: "member", status: "active" });
  for (let index = 0; index < 3; index += 1) {
    await seedChat(knex, { homeId: elsewhere.homeId, kind: "private", title: `Other ${index}`, people: [elsewhere.anna, here.ben] });
  }
  await knex("chat_people").whereIn("workspace_id", [here.homeId, elsewhere.homeId]).where({ user_id: here.ben }).update({ unread: true });
  await knex("push_queue").insert(queuedNote(here.homeId, here.ben, plans.id, message));
  assert.deepEqual(await sweep.sweepOnce(), swept(1));
  assert.equal(sent[0].badge, 1, "this home's one unread chat");
});

test("a notification's unread count leaves a muted chat out, as the open app does", async (context) => {
  const { homeId, slug, anna, ben, botId } = await home(context);
  const { sweep, sent } = await startSweep(context, slug);
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [botId] });
  const quiet = await seedChat(knex, { homeId, kind: "private", title: "Quiet", people: [anna, ben], bots: [botId] });
  const [message] = await seedMessages(knex, { homeId, chatId: plans.id, rows: [{ userId: anna, body: { text: "Hi" } }] });
  // Ben has news in both chats, and muted the quiet one: the open app's icon counts only Plans.
  await knex("chat_people").where({ workspace_id: homeId, user_id: ben }).update({ unread: true });
  await knex("chat_people").where({ conversation_id: quiet.id, user_id: ben }).update({ muted: true });
  await knex("push_queue").insert(queuedNote(homeId, ben, plans.id, message));
  assert.deepEqual(await sweep.sweepOnce(), swept(1));
  assert.equal(sent[0].badge, 1, "Plans, not the muted chat");
});

// D-15, D-19: a sweep takes its notifications out of the queue before it sends them, so a send that fails puts them
// back, as the sweep folded them, due a minute later: they go at the next sweep after that, once, and are never lost.
test("a batch whose send fails is put back and goes at a later sweep, once", async (context) => {
  const { homeId, slug, anna, ben, botId } = await home(context);
  const { sweep, sent, due, failing } = await startSweep(context, slug);
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [botId] });
  const [older, newer] = await seedMessages(knex, { homeId, chatId: plans.id, rows: [{ userId: anna, body: { text: "Oak?" } }, { userId: anna, body: { text: "Pine?" } }] });
  await knex("chat_people").where({ conversation_id: plans.id }).update({ unread: true });
  await knex("push_queue").insert([queuedNote(homeId, ben, plans.id, older), queuedNote(homeId, ben, plans.id, newer, { kind: "waiting", due: false })]);
  failing.next = 1;
  // The sweep's time is the server's clock, held here.
  const sweptAt = Date.now();
  await heldAt(context, sweptAt, () => assert.rejects(sweep.sweepOnce(), { message: "push-core couldn't read people's devices" }));
  const kept = await knex("push_queue").where({ workspace_id: homeId }).select("user_id", "chat_id", "kind", "message_id", "send_after");
  assert.deepEqual(kept.map((row) => [String(row.user_id), String(row.chat_id), row.kind, String(row.message_id), new Date(row.send_after).getTime()]),
    [[ben, String(plans.id), "waiting", String(newer), sweptAt + 60_000]], "put back once, as the sweep folded it, a minute on");
  assert.deepEqual(await sweep.sweepOnce(), swept(0), "not again at once");
  await due();
  assert.deepEqual(await sweep.sweepOnce(), swept(1));
  assert.deepEqual(sent.splice(0).map((note) => [note.userIds[0], note.kind, note.body]), [[ben, "waiting", "Pine?"]]);
  assert.deepEqual(await sweep.sweepOnce(), swept(0), "sent once");
  assert.deepEqual(await knex("push_queue").where({ workspace_id: homeId }), []);
});

test("the database refuses what the notification queue must never hold", async (context) => {
  const { homeId, anna, botId } = await home(context);
  const chat = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna], bots: [botId] });
  const [message] = await seedMessages(knex, { homeId, chatId: chat.id, rows: [{ botId, body: { text: "Hi" } }] });
  const queued = { workspace_id: homeId, user_id: anna, chat_id: chat.id, kind: "messages", message_id: message, send_after: new Date() };
  const refused = async (row, constraint) => {
    await assert.rejects(knex("push_queue").insert(row), (error) => error.constraint === constraint, constraint);
  };
  await refused({ ...queued, kind: "other" }, "ck_push_queue_kind");
  await refused({ ...queued, chat_id: 0 }, "push_queue_chat_id_fkey");
  // A chat deleted takes its waiting notifications with it.
  await knex("push_queue").insert(queued);
  await knex("conversations").where({ id: chat.id }).del();
  assert.equal(await knex("push_queue").where({ user_id: anna }).first(), undefined);
});

// The security pass's try: a notification is about a private chat's words, so one queued for a person who has since
// left the chat (or been taken out of it) is never sent; what the chat said stays with the people still in it.
test("a person taken out of a private chat before their notification is due is sent nothing of it", async (context) => {
  const { homeId, slug, anna, ben, botId } = await home(context);
  const { sweep, sent } = await startSweep(context, slug);
  const plans = await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [botId] });
  const [said] = await seedMessages(knex, { homeId, chatId: plans.id, rows: [{ userId: anna, body: { text: "The safe's code is 4512" } }] });
  await knex("chat_people").where({ conversation_id: plans.id }).update({ unread: true });
  await knex("push_queue").insert(queuedNote(homeId, ben, plans.id, said));
  await knex("chat_people").where({ conversation_id: plans.id, user_id: ben }).del();
  assert.deepEqual(await sweep.sweepOnce(), swept(0));
  assert.deepEqual([sent, await knex("push_queue").where({ workspace_id: homeId })], [[], []]);
});
