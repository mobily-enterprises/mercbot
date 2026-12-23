import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/bots/src/server/registerRoutes.js";
import { seedChat } from "../support/chatFixtures.mjs";
import { homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { queriesDuring, rowsFrom } from "../support/queryCount.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";

// Blocking a person in a home (D-227): the blocked person can't start a direct chat with the one who blocked them, nor
// write in the one they have, and their "@" and notifications don't reach them, while the blocker can still write to
// them and both stay in the rooms they share. A person's list is their own and their home's: blocking yourself or
// someone who isn't in the home is refused, and unblocking undoes it all. Against the disposable test database; no bot
// is asked to answer.

/** A home of Anna, Ben and Carla, and the turns. */
async function setup(context) {
  const kit = await startChatTurns(context);
  const { homeId, people: [anna, ben, carla] } = await homeOfPeople(kit, ["Anna", "Ben", "Carla"]);
  const as = (person) => kit.as(person, homeId);
  /** `person` writes `text` in a chat; the message as stored. */
  const say = async (chatId, person, text) => (await kit.turns.chat.sendMessage(chatId, { text }, as(person))).messages.at(-1);
  const place = async (chatId, person) => (await kit.chats.get(chatId, as(person))).chat.place;
  /** The people of a chat, by id. */
  const peopleOf = async (chatId) => (await kit.knex("chat_people").where({ conversation_id: chatId }).select("user_id")).map((row) => String(row.user_id)).sort();
  const queuedFor = async (chatId) => (await kit.knex("push_queue").where({ chat_id: chatId }).select("user_id")).map((row) => String(row.user_id)).sort();
  return { ...kit, asIn: kit.as, homeId, anna, ben, carla, as, say, place, peopleOf, queuedFor };
}

const BLOCKED = { statusCode: 409, code: "bots_person_blocked", message: "You can't message this person." };

test("someone blocked can't start a direct chat with, or write to, the one who blocked them, who can still write to them", async (context) => {
  const { chats, anna, ben, carla, as, say, peopleOf } = await setup(context);
  const { chat: pair } = await chats.personDirect(ben, as(anna));
  await say(pair.id, ben, "Hi Anna");

  assert.deepEqual(await chats.block(ben, as(anna)), { blocked: [ben] });
  await assert.rejects(say(pair.id, ben, "Anna?"), BLOCKED, "not in the chat they have");
  await assert.rejects(chats.personDirect(anna, as(ben)), BLOCKED, "nor by starting one");
  assert.equal((await say(pair.id, anna, "Please stop.")).body.text, "Please stop.", "the blocker still writes to them");
  const withCarla = (await chats.personDirect(carla, as(ben))).chat.id;
  assert.deepEqual(await peopleOf(withCarla), [ben, carla].sort(), "and the blocked person has a direct chat with everyone else");

  assert.deepEqual(await chats.unblock(ben, as(anna)), { blocked: [] });
  assert.equal((await say(pair.id, ben, "Sorry.")).body.text, "Sorry.", "unblocking undoes it");
});

test("someone blocked can't bring the one who blocked them into a room, or react to their messages", async (context) => {
  const { knex, chats, turns, homeId, anna, ben, carla, as, say, peopleOf } = await setup(context);
  const kitchen = (await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben, carla] })).id;
  const annaSaid = await say(kitchen, anna, "Oak.");
  await chats.block(ben, as(anna));

  const refused = { statusCode: 409, code: "bots_person_blocked", message: "You can't add someone who blocked you." };
  await assert.rejects(chats.create({ kind: "private", title: "Just us", people: [anna] }, as(ben)), refused, "not in a new room");
  const den = (await chats.create({ kind: "private", title: "Den", people: [carla] }, as(ben))).chat.id;
  await assert.rejects(chats.addMembers(den, { people: [anna, carla] }, as(ben)), refused, "nor added to one");
  await assert.rejects(turns.chat.react(kitchen, annaSaid.id, "👍", as(ben)), BLOCKED, "nor a reaction to her message");

  const carlaSaid = await say(kitchen, carla, "Walnut.");
  const reacted = (await turns.chat.react(kitchen, carlaSaid.id, "👍", as(ben))).messages;
  assert.deepEqual(reacted.map((message) => [message.id, message.body.reactions]), [[carlaSaid.id, { [`user:${ben}`]: "👍" }]], "Ben reacts to Carla's");
  await chats.addMembers(den, { people: [anna] }, as(carla));
  assert.deepEqual(await peopleOf(den), [anna, ben, carla].sort(), "Carla adds Anna to the room");
});

test("someone blocked mentioning the one who blocked them leaves no \"@\" and no notification for them, but does for others", async (context) => {
  const { knex, chats, homeId, anna, ben, carla, as, say, place, queuedFor } = await setup(context);
  const kitchen = (await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben, carla] })).id;
  await chats.block(ben, as(anna));

  const said = await say(kitchen, ben, `<@person:${anna}> <@person:${carla}> oak or walnut?`);
  assert.deepEqual(said.body.mentionedPeople.map((person) => person.id), [anna, carla], "the message still names them as written");
  assert.deepEqual([(await place(kitchen, anna)).mentioned, (await place(kitchen, carla)).mentioned], [false, true]);
  assert.deepEqual(await queuedFor(kitchen), [carla], "only Carla is notified");

  // Both stay in the room they share, and Anna's own messages reach Ben as before.
  await say(kitchen, anna, `<@person:${ben}> walnut.`);
  assert.equal((await place(kitchen, ben)).mentioned, true);
});

test("a person's blocks are theirs and their home's: not themselves, not a stranger, and none another person can read", async (context) => {
  const { chats, anna, ben, carla, as, homeId, knex, cleanup } = await setup(context);
  await assert.rejects(chats.block(anna, as(anna)), { statusCode: 400, code: "bots_block_self" });
  const { people: [stranger] } = await homeOfPeople({ knex, cleanup }, ["Zed"]);
  await assert.rejects(chats.block(stranger, as(anna)), { statusCode: 404, code: "bots_person_not_found" });
  await assert.rejects(chats.block("not-an-id", as(anna)), { statusCode: 404, code: "bots_person_not_found" });

  await chats.block(ben, as(anna));
  await chats.block(ben, as(anna));
  assert.deepEqual(await chats.blocked(as(anna)), [ben], "blocking twice keeps one");
  assert.deepEqual(await chats.blocked(as(carla)), [], "Carla's list is her own");
  assert.deepEqual(await chats.blockedPeople(as(anna)), { blocked: [ben], people: [{ id: ben, name: "Ben" }], others: true }, "Settings names them");
  assert.equal(Number((await knex("person_blocks").where({ workspace_id: homeId }).count("id as n").first()).n), 1);
});

test("a home of one person has no one to block, which Settings is told", async (context) => {
  const { knex, cleanup, chats, asIn } = await setup(context);
  const { homeId: solo, people: [zoe] } = await homeOfPeople({ knex, cleanup }, ["Zoe"]);
  assert.deepEqual(await chats.blockedPeople(asIn(zoe, solo)), { blocked: [], people: [], others: false });
});

test("a block is in its home alone: the same two people in another home message each other as before", async (context) => {
  const { knex, cleanup, chats, anna, ben, as, asIn, homeId, peopleOf } = await setup(context);
  const [other] = await knex("workspaces").insert({ slug: `blocks-elsewhere-${homeId}`, name: "Elsewhere", owner_user_id: anna, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: other.id }).del());
  await knex("workspace_memberships").insert([
    { workspace_id: other.id, user_id: anna, role_sid: "owner", status: "active" },
    { workspace_id: other.id, user_id: ben, role_sid: "member", status: "active" }
  ]);
  await knex("workspace_settings").insert({ workspace_id: other.id });
  const elsewhere = (person) => asIn(person, String(other.id));

  await chats.block(ben, as(anna));
  assert.deepEqual(await chats.blocked(elsewhere(anna)), [], "Anna's list there is empty");
  const there = (await chats.personDirect(anna, elsewhere(ben))).chat.id;
  assert.deepEqual(await peopleOf(there), [anna, ben].sort(), "Ben still has a direct chat with Anna there");
  assert.equal(String((await knex("conversations").where({ id: there }).first("workspace_id")).workspace_id), String(other.id), "in that home");
});

test("a message's notifications read who blocked its author once, however many people it reaches", async (context) => {
  const { knex, cleanup, chats, turns, asIn } = await setup(context);
  // A home of its own: Ben, and thirty people who all blocked him.
  const { homeId, people: [ben, ...blockers] } = await homeOfPeople({ knex, cleanup }, ["Ben", ...Array.from({ length: 30 }, (_, n) => `Blocker${n + 1}`)]);
  for (const blocker of blockers) await chats.block(ben, asIn(blocker, homeId));
  const small = (await seedChat(knex, { homeId, kind: "public", title: "Small", people: [ben, ...blockers.slice(0, 2)] })).id;
  const big = (await seedChat(knex, { homeId, kind: "public", title: "Big", people: [ben, ...blockers] })).id;
  const mentioning = (people) => people.map((person) => `<@person:${person}>`).join(" ");
  const say = (chatId, text) => turns.chat.sendMessage(chatId, { text }, asIn(ben, homeId));
  const two = await queriesDuring(knex, () => say(small, `${mentioning(blockers.slice(0, 2))} two`));
  const thirty = await queriesDuring(knex, () => say(big, `${mentioning(blockers)} thirty`));
  assert.equal(thirty, two, "mentioning thirty people who blocked the author costs what two do");
});

test("the table keeps one row a pair and never a person blocking themselves; Settings' list reads the same for one or five", async (context) => {
  const { knex, cleanup, chats, asIn } = await setup(context);
  const { homeId, people: [zoe, ...others] } = await homeOfPeople({ knex, cleanup }, ["Zoe", "Ann", "Bo", "Cy", "Di", "Ed"]);
  const row = (userId, blockedUserId) => ({ workspace_id: homeId, user_id: userId, blocked_user_id: blockedUserId });
  await assert.rejects(knex("person_blocks").insert(row(zoe, zoe)), { code: "23514", constraint: "person_blocks_not_self" });
  await knex("person_blocks").insert(row(zoe, others[0]));
  await assert.rejects(knex("person_blocks").insert(row(zoe, others[0])), { code: "23505", constraint: "person_blocks_pair_unique" });

  const one = await queriesDuring(knex, () => chats.blockedPeople(asIn(zoe, homeId)));
  for (const other of others.slice(1)) await chats.block(other, asIn(zoe, homeId));
  const five = await queriesDuring(knex, async () => assert.equal((await chats.blockedPeople(asIn(zoe, homeId))).people.length, 5));
  assert.equal(five, one, "the same reads however many people are blocked");
});

test("Settings learns whether anyone else is in the home from at most two memberships, however many people it has", async (context) => {
  const { knex, cleanup, chats, asIn } = await setup(context);
  const sent = async (names) => {
    const { homeId, people: [first] } = await homeOfPeople({ knex, cleanup }, names);
    let others = null;
    const rows = await rowsFrom(knex, "workspace_memberships", async () => ({ others } = await chats.blockedPeople(asIn(first, homeId))));
    return { others, rows };
  };
  assert.deepEqual(await sent(["Una", "Vic"]), { others: true, rows: 2 });
  assert.deepEqual(await sent(Array.from({ length: 12 }, (_, index) => `Person ${index + 1}`)), { others: true, rows: 2 });
});

// Settings' Blocked people asks the home's routes (src/components/mercbot/chatsApi.js: `GET /blocks`, and `PUT` and
// `DELETE /blocks/<their id>`), which hand the service the person named in the address.
test("blocking, listing and unblocking a person go through the home's blocks routes, the person named by id in the address", async (context) => {
  const { chats, records, homeId, anna, ben } = await setup(context);
  const routes = registeredRoutes((http) => registerRoutes(http, {
    bots: { chats }, approvals: {}, notices: {}, meter: { track: (_who, work) => work() }, records, streams: new Set()
  }));
  /** Anna's call of the home's route `method` `path`, with `params`, as JSKIT hands it over: its answer. */
  const call = (method, path, params = {}) => {
    const key = `${method} /api/w/:workspaceSlug${path}`;
    assert.ok(routes.has(key), `${key} is one of the home's routes`);
    const request = {
      method,
      params: { workspaceSlug: "rossi", ...params },
      user: { id: anna },
      workspace: { id: homeId, slug: "rossi" },
      membership: { roleSid: "owner" },
      permissions: []
    };
    request.callOptions = async () => requestContextOptions(request);
    return callRoute(routes.get(key).handler, request);
  };
  assert.deepEqual(await call("PUT", "/blocks/:userId", { userId: ben }), { status: 200, body: { blocked: [ben] } });
  assert.deepEqual(await call("GET", "/blocks"), { status: 200, body: { blocked: [ben], people: [{ id: ben, name: "Ben" }], others: true } });
  assert.deepEqual(await call("DELETE", "/blocks/:userId", { userId: ben }), { status: 200, body: { blocked: [] } });
  assert.deepEqual(await call("GET", "/blocks"), { status: 200, body: { blocked: [], people: [], others: true } });
});
