import assert from "node:assert/strict";
import test from "node:test";
import { createOnboarding } from "../../packages/bots/src/server/onboarding.js";
import { createNotices } from "../../packages/notices/src/server/notices.js";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// What the bots' batch and write paths cost as a home grows: each sends the same statements for a few rows as for a
// realistic number (a home's app chats, the chats a person's routines are in, its people, a chat's messages).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const MANAGE = ["workspace.settings.update"];

/** The turns on the test database, in a home of Pat (its owner) and Kim; `options` go to startChatTurns. */
async function kitchen(context, options = {}) {
  const kit = await startChatTurns(context, options);
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const owner = memberOptions({ userId: pat, homeId, role: "owner", permissions: MANAGE });
  const asHome = { context: kit.systemContext("count the bots' statements").forWorkspace(homeId) };
  return { kit, knex: kit.knex, homeId, pat, kim, owner, asHome };
}

/** `count` more members of the home, removed with it. */
async function morePeople({ knex, cleanup }, homeId, count) {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const people = (await knex("users").insert(Array.from({ length: count }, (_, index) => ({
    auth_provider: "test",
    auth_provider_user_sid: `count-${stamp}-${index}`,
    email: `count-${stamp}-${index}@example.com`,
    username: `count${stamp}${index}`,
    display_name: `Person ${index}`
  }))).returning("id")).map((row) => String(row.id));
  await knex("workspace_memberships").insert(people.map((userId) => ({ workspace_id: homeId, user_id: userId, role_sid: "member", status: "active" })));
  cleanup.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", people).del();
  });
  return people;
}

test("a new Builder takes over 2 app chats in the statements it takes over 22", async (context) => {
  const { kit, knex, homeId, pat, owner } = await kitchen(context);
  const [ada, bo, cy, dot, eve] = await botsOf(kit, homeId, pat, ["Ada", "Bo", "Cy", "Dot", "Eve"]);
  /** `count` app chats with Ada (the old Builder) and Cy in them, a routine of Cy's in each. */
  const appChats = async (from, count) => {
    const made = [];
    for (let index = from; index < from + count; index++) {
      const chat = await seedChat(knex, { homeId, title: `App ${index}`, appId: `app${index}${homeId}`, people: [pat], bots: [ada, cy] });
      await knex("bot_routines").insert({ workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(cy), name: `R${index}`, schedule: "daily", made_by: pat });
      made.push(chat.id);
    }
    return made;
  };
  const change = (toBotId) => queriesDuring(knex, () => kit.records.chats.withTransaction(owner, (txOptions) => kit.records.chats.changeAppBuilder({ toBotId }, txOptions)));
  /** Each chat's leader and where its routines are, as the bot ids of their seats. */
  const led = async (chatIds) => {
    const rows = await knex("conversations as c").join("chat_bots as s", "s.id", "c.lead_chat_bot_id").whereIn("c.id", chatIds).pluck("s.bot_id");
    const routines = await knex("bot_routines as r").join("chat_bots as s", "s.id", "r.chat_bot_id").whereIn("s.conversation_id", chatIds).pluck("s.bot_id");
    return { leaders: [...new Set(rows.map(String))], routines: [...new Set(routines.map(String))], count: routines.length };
  };

  // Seating the first Builder reads the table's unique indexes once for the process: not a cost of the rows.
  const first = await appChats(0, 2);
  await change(bo);
  assert.deepEqual(await led(first), { leaders: [bo], routines: [bo], count: 2 });
  const few = await change(dot);
  assert.deepEqual(await led(first), { leaders: [dot], routines: [dot], count: 2 });

  const all = [...first, ...(await appChats(2, 20))];
  const many = await change(eve);
  assert.deepEqual(await led(all), { leaders: [eve], routines: [eve], count: 22 }, "every app chat led by Eve, with every routine there");
  assert.equal(many, few, `22 app chats take the statements 2 do (${few})`);
});

/**
 * Real notices on the kit's own database connection, so their statements are counted with the rest, made once the kit
 * is (`connect`), and what Pat and Kim hear on another server's connection (`told`: each a chat id, with the person).
 */
function realNotices(context) {
  let sender = null;
  const told = [];
  // The test waiting in heard(), for this many notices.
  let waiting = null;
  const hear = (entry) => {
    told.push(entry);
    if (waiting && told.length >= waiting.count) waiting.resolve();
  };
  const notices = {
    publish: (...args) => sender.publish(...args),
    publishEach: (...args) => sender.publishEach(...args),
    publishMany: (...args) => sender.publishMany(...args),
    subscribe: () => () => {},
    onMissed: () => () => {}
  };
  async function connect(knex, people) {
    sender = createNotices({ knex });
    const elsewhere = createNotices({ knex });
    context.after(() => Promise.all([sender.close(), elsewhere.close()]));
    for (const person of people) elsewhere.subscribe("bots", person, (event) => hear(`${person}:${event.chatId}`));
    // The listening connection connects in the background: until it hears its own notice.
    let ready = false;
    elsewhere.subscribe("bots", "ready", () => (ready = true));
    for (let tries = 0; !ready; tries += 1) {
      assert.ok(tries < 500, "the notices connection never listened");
      await sender.publish("bots", "ready", {});
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  /** Waits until `count` notices are heard, failing past a coarse bound; answers them, sorted, and forgets them. */
  async function heard(count) {
    if (told.length < count) {
      let bound = null;
      await Promise.race([new Promise((resolve) => (waiting = { count, resolve })), new Promise((resolve) => (bound = setTimeout(resolve, 10_000)))]);
      clearTimeout(bound);
      waiting = null;
    }
    assert.ok(told.length >= count, `heard ${told.length} of ${count} notices`);
    return told.splice(0).sort();
  }
  return { notices, connect, heard };
}

test("pausing what someone made in 2 chats takes the statements pausing it in 30 does, its notices included", async (context) => {
  const real = realNotices(context);
  const { kit, knex, homeId, pat, kim, asHome } = await kitchen(context, { notices: real.notices });
  await real.connect(knex, [pat, kim]);
  const toldOf = (chatIds) => chatIds.flatMap((id) => [`${pat}:${id}`, `${kim}:${id}`]).sort();
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  /** `count` chats of Pat and Kim with Ada, a routine Kim made in each. */
  const chats = async (from, count) => {
    const made = [];
    for (let index = from; index < from + count; index++) {
      const chat = await seedChat(knex, { homeId, title: `Chat ${index}`, people: [pat, kim], bots: [ada] });
      await knex("bot_routines").insert({ workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(ada), name: `R${index}`, schedule: "daily", made_by: kim, enabled: true });
      made.push(chat.id);
    }
    return made;
  };
  const line = { text: "Paused: its maker left", detail: (paused) => `Kim left the home, so the ${paused} they made paused.` };
  const pause = () => queriesDuring(knex, () => kit.records.chats.withTransaction(asHome, (txOptions) => kit.turns.pauseMadeBy({ userId: kim, homeId }, line, txOptions)));
  const lines = async (chatIds) => (await knex("messages").whereIn("conversation_id", chatIds).where({ kind: "event" }).select("conversation_id", "body"))
    .map((row) => [String(row.conversation_id), row.body.detail]).sort();

  const first = await chats(0, 2);
  const few = await pause();
  assert.deepEqual(await lines(first), first.map((id, index) => [id, `Kim left the home, so the routine "R${index}" they made paused.`]).sort());
  assert.deepEqual(await real.heard(4), toldOf(first), "each chat's people hear of its line");

  const more = await chats(2, 28);
  const many = await pause();
  assert.equal(Number((await knex("bot_routines").where({ workspace_id: homeId, enabled: true }).count("* as n").first()).n), 0);
  assert.deepEqual(await lines(more), more.map((id, index) => [id, `Kim left the home, so the routine "R${index + 2}" they made paused.`]).sort());
  assert.deepEqual(await real.heard(56), toldOf(more));
  assert.equal(many, few, `30 chats take the statements 2 do (${few})`);
});

test("pausing an archived bot's work in 2 chats takes the statements pausing it in 30 does, its notices included", async (context) => {
  const real = realNotices(context);
  const { kit, knex, homeId, pat, owner } = await kitchen(context, { notices: real.notices });
  await real.connect(knex, [pat]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  /** `count` chats with Ada, a routine of hers in each; her seats there. */
  const seats = async (from, count) => {
    const made = [];
    for (let index = from; index < from + count; index++) {
      const chat = await seedChat(knex, { homeId, title: `Chat ${index}`, people: [pat], bots: [ada] });
      await knex("bot_routines").insert({ workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(ada), name: `R${index}`, schedule: "daily", made_by: pat, enabled: true });
      made.push({ id: chat.chatBotIds.get(ada), chatId: chat.id });
    }
    return made;
  };
  const line = { text: "Paused: its bot is archived", detail: (paused) => `Ada is archived, so its ${paused} paused.` };
  const pauseRoutines = (list) => queriesDuring(knex, () => kit.records.chats.withTransaction(owner, (txOptions) => kit.turns.pauseWork(list, line, txOptions)));
  const lines = async (list) => (await knex("messages").whereIn("conversation_id", list.map((seat) => seat.chatId)).where({ kind: "event" }).select("conversation_id", "body"))
    .map((row) => [String(row.conversation_id), row.body.detail]).sort();

  const first = await seats(0, 2);
  const few = await pauseRoutines(first);
  assert.deepEqual(await lines(first), first.map((seat, index) => [seat.chatId, `Ada is archived, so its routine "R${index}" paused.`]).sort());
  assert.deepEqual(await real.heard(2), first.map((seat) => `${pat}:${seat.chatId}`).sort());

  const more = await seats(2, 28);
  const many = await pauseRoutines(more);
  assert.deepEqual(await lines(more), more.map((seat, index) => [seat.chatId, `Ada is archived, so its routine "R${index + 2}" paused.`]).sort());
  assert.deepEqual(await real.heard(28), more.map((seat) => `${pat}:${seat.chatId}`).sort());
  assert.equal(many, few, `30 chats take the statements 2 do (${few})`);
});

test("the home's people join and leave its chats in the same statements for 3 people as for 45", async (context) => {
  const { kit, knex, homeId, pat, kim, asHome } = await kitchen(context);
  const everyone = await seedChat(knex, { homeId, title: "Everyone", everyone: true, people: [pat, kim] });
  const sync = async () => {
    let answer;
    const count = await queriesDuring(knex, async () => { answer = await kit.records.chats.syncMembers(asHome); });
    return { count, departed: [...answer.departed].sort(), joined: [...answer.joined].sort() };
  };
  /** People who leave the home with places in `chats` of its chats. */
  const leaving = async (people, chats) => {
    for (let index = 0; index < chats; index++) await seedChat(knex, { homeId, title: `Chat ${index}`, people: [pat, ...people] });
    await knex("workspace_memberships").where({ workspace_id: homeId }).whereIn("user_id", people).del();
  };

  // Seating people the first time reads the table's unique indexes once for the process: not a cost of the rows.
  const [lee] = await morePeople(kit, homeId, 1);
  assert.deepEqual((await sync()).joined, [lee]);
  const [ivy] = await morePeople(kit, homeId, 1);
  const [gone] = await morePeople(kit, homeId, 1);
  await leaving([gone], 2);
  const few = await sync();
  assert.deepEqual({ departed: few.departed, joined: few.joined }, { departed: [gone], joined: [ivy] });

  const joining = await morePeople(kit, homeId, 25);
  const left = await morePeople(kit, homeId, 15);
  await leaving(left, 10);
  const many = await sync();
  assert.deepEqual({ departed: many.departed, joined: many.joined }, { departed: [gone, ...left].sort(), joined: [...joining].sort() });
  assert.deepEqual((await knex("chat_people").where({ conversation_id: everyone.id }).pluck("user_id")).map(String).sort(), [pat, kim, lee, ivy, ...joining].sort());
  assert.equal(many.count, few.count, `45 people take the statements 3 do (${few.count})`);
});

test("a discussion's estimate reads a chat of 10 messages in the statements it reads one of 300", async (context) => {
  const { kit, knex, homeId, pat, kim, owner } = await kitchen(context);
  const [ada, bo] = await botsOf(kit, homeId, pat, ["Ada", "Bo"]);
  const chatOf = async (messages) => {
    const chat = await seedChat(knex, { homeId, people: [pat, kim], bots: [ada, bo], madeBy: pat });
    await seedMessages(knex, { homeId, chatId: chat.id, rows: Array.from({ length: messages }, (_, index) => ({ userId: index % 2 ? kim : pat, body: { text: `Line ${index}` } })) });
    return chat.id;
  };
  const propose = async (chatId) => {
    let card;
    const count = await queriesDuring(knex, async () => { [card] = (await kit.turns.chat.discuss(chatId, { question: "Paint or paper?" }, owner)).messages; });
    return { count, card };
  };

  const few = await propose(await chatOf(10));
  const many = await propose(await chatOf(300));
  assert.ok(many.card.body.choices[0].upToNano > few.card.body.choices[0].upToNano, "the longer chat costs more to discuss");
  assert.equal(many.count, few.count, `300 messages take the statements 10 do (${few.count})`);
});

test("a welcome chat's step reads the same statements in a chat of 3 messages and a home of 2, as in one of 200 and 40", async (context) => {
  const { kit, knex, homeId, pat, owner } = await kitchen(context);
  const onboarding = createOnboarding({ records: kit.records, chats: kit.chats, model: null, meter: kit.meter, notices: { publishEach: async () => {} }, workspaces: {} });
  const [main] = (await knex("bots").insert({ workspace_id: homeId, made_by: pat, name: "Mercbot", color: "#1E86FC", is_main: true }).returning("id")).map((row) => String(row.id));
  const chat = await seedChat(knex, { homeId, direct: { userId: pat, botId: main }, onboardingStep: "rename" });
  await seedMessages(knex, { homeId, chatId: chat.id, rows: [
    { userId: pat, body: { text: "Hello" } },
    { botId: main, kind: "choice", body: { purpose: "bot-name", options: ["Juno", "Milo"], chosen: "Juno" } },
    { botId: main, body: { text: "Juno it is." } }
  ] });
  const advance = async () => {
    const count = await queriesDuring(knex, () => onboarding.advance(chat.id, "rename", { displayName: "Pat" }, owner));
    return { count };
  };

  const few = await advance();
  assert.equal((await knex("bots").where({ id: main }).first()).name, "Juno");
  assert.equal((await knex("conversations").where({ id: chat.id }).first()).onboarding_step, "home-for", "a home of the main bot alone is asked what it's for");

  // The same step again, from where it started: the bot not yet renamed, its name the latest choice, and Pat's place read.
  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "rename" });
  await knex("messages").where({ conversation_id: chat.id, kind: "choice" }).whereRaw("body ->> 'purpose' = 'home-for'").del();
  await knex("bots").where({ id: main }).update({ name: "Mercbot" });
  await knex("chat_people").where({ conversation_id: chat.id }).update({ unread: false });
  await seedMessages(knex, { homeId, chatId: chat.id, rows: Array.from({ length: 197 }, (_, index) => ({ userId: pat, body: { text: `Line ${index}` } })) });
  await morePeople(kit, homeId, 38);
  await botsOf(kit, homeId, pat, Array.from({ length: 30 }, (_, index) => `Bot ${index}`));
  const many = await advance();
  assert.equal((await knex("conversations").where({ id: chat.id }).first()).onboarding_step, "home-people", "a home with other bots is asked who else uses it");
  assert.equal(many.count, few.count, `a chat of 200 in a home of 40 takes the statements of 3 in a home of 2 (${few.count})`);
});
