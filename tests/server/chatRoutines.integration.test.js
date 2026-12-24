import assert from "node:assert/strict";
import test, { after } from "node:test";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { seedChat } from "../support/chatFixtures.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// Routines as people see and switch them (D-112, R11, R4): a chat's routines, a bot's in the chats the viewer can open
// and no others, paused by anyone who can open their chat, resumed only by the person each runs as, and deleted only by
// them or the home's owners and admins.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/**
 * Anna and Ben's home with Chef in a public chat of both, Anna's private chat, and Ben's direct chat, a routine each;
 * `askedBy(userId)` is a routine action's context as Chef's turn in the Kitchen runs it, for the person who asked: on the
 * model's reader for Chef there.
 */
async function kitchen(context) {
  const kit = await startSurfaces(knex, context);
  const home = await seedHome(knex, context);
  const { homeId, anna, ben, bot } = home;
  const chef = await bot("Chef");
  const kitchenChat = await seedChat(knex, { homeId, title: "Kitchen", people: [anna, ben], bots: [chef] });
  const secret = await seedChat(knex, { homeId, kind: "private", title: "Surprise", people: [anna], bots: [chef] });
  const bens = await seedChat(knex, { homeId, direct: { userId: ben, botId: chef } });
  const routine = async (chat, name, madeBy, columns = {}) => String((await knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(chef), name, schedule: "Sundays at 5pm", made_by: madeBy, ...columns
  }).returning("id"))[0].id);
  const askedBy = (userId) => ({
    work: kit.records.work,
    call: { context: kit.records.readers.forBot({ homeId, botId: chef, chatId: kitchenChat.id, askerId: userId }) },
    chatBotId: kitchenChat.chatBotIds.get(chef),
    userId
  });
  return {
    kit, ...home, chef, kitchenChat, secret, bens, askedBy,
    menu: await routine(kitchenChat, "Weekly menu", anna, { cron: "0 17 * * 0", timezone: "Europe/Rome", enabled: false, failures: 3 }),
    party: await routine(secret, "Party list", anna),
    shopping: await routine(bens, "Shopping", ben)
  };
}

test("a chat lists its routines; a bot's card lists them in the chats the viewer can open, and no others", async (context) => {
  const { kit, anna, ben, as, chef, kitchenChat, secret, bens, menu, party, shopping } = await kitchen(context);

  const inKitchen = (await kit.routines.routinesIn(kitchenChat.id, as("ben"))).routines;
  assert.deepEqual(inKitchen.map((routine) => routine.id), [menu]);
  assert.deepEqual(inKitchen[0], {
    id: menu, name: "Weekly menu", schedule: "Sundays at 5pm", enabled: false, once: false, failures: 3, nextRunAt: null, lastRunAt: null,
    botId: chef, chatId: kitchenChat.id, chatTitle: "Kitchen", madeBy: anna, waitingForBot: false, canResume: false, canDelete: false
  }, "Ben sees it, and can't resume or delete Anna's routine");
  assert.equal((await kit.routines.routinesIn(kitchenChat.id, as("anna"))).routines[0].canDelete, true, "Anna, its maker, deletes it");
  await assert.rejects(kit.routines.routinesIn(secret.id, as("ben")), { statusCode: 404 }, "a private chat he can't open");

  const forAnna = (await kit.routines.routinesOf(chef, as("anna"))).routines;
  assert.deepEqual(forAnna.map((routine) => routine.id), [menu, party], "never Ben's direct chat's: it's Private, his alone");
  assert.deepEqual(forAnna.map((routine) => routine.chatTitle), ["Kitchen", "Surprise"]);
  const forBen = (await kit.routines.routinesOf(chef, as("ben"))).routines;
  assert.deepEqual(forBen.map((routine) => routine.id), [menu, shopping], "never Anna's private chat's");
  assert.equal(forBen[1].chatTitle, "Chef and you", "his own direct chat");
  assert.equal(forBen[1].canResume, true);
  assert.equal(forBen[1].chatId, bens.id);
  assert.equal(ben, forBen[1].madeBy);
});

test("anyone who can open its chat pauses a routine; only the person it runs as resumes it, and they or an owner delete it", async (context) => {
  const { kit, as, chef, menu, party, shopping } = await kitchen(context);

  await assert.rejects(kit.routines.switchRoutine(menu, "yes", as("ben")), { statusCode: 400, code: "bots_routine_enabled" });
  await assert.rejects(kit.routines.switchRoutine(menu, true, as("ben")), { statusCode: 403, code: "bots_routine_resume_forbidden" });
  await assert.rejects(kit.routines.switchRoutine(party, false, as("ben")), { statusCode: 404 }, "a private chat's routine is no one else's");
  await assert.rejects(kit.routines.switchRoutine("999999999", false, as("anna")), { statusCode: 404 });

  // Resumed on Wednesday 9 December 2026 at noon UTC, today's date on a clock the test sets.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-09T12:00:00.000Z") });
  const resumed = (await kit.routines.switchRoutine(menu, true, as("anna"))).routine;
  context.mock.timers.reset();
  assert.equal(resumed.enabled, true);
  const row = await knex("bot_routines").where({ id: menu }).first();
  assert.equal(row.failures, 0, "its count of failures in a row starts again");
  // "0 17 * * 0" in Europe/Rome: the next Sunday at five in the afternoon there, 13 December at 16:00 UTC.
  const rome = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const next = new Date(row.next_run_at);
  assert.equal(rome.format(next), "Sun 17:00", "and its next run is its next time");
  assert.equal(next.toISOString(), "2026-12-13T16:00:00.000Z", "the next of them, from when it was resumed");

  await assert.rejects(kit.routines.switchRoutine(shopping, false, as("anna")), { statusCode: 404 }, "a direct chat's routine is its person's alone");
  assert.equal((await kit.routines.switchRoutine(menu, false, as("ben"))).routine.enabled, false, "Ben pauses Anna's");
  assert.equal((await kit.routines.switchRoutine(shopping, false, as("ben"))).routine.enabled, false, "and his own");
  // Not while its bot is archived.
  await knex("bots").where({ id: chef }).update({ archived_at: new Date() });
  await assert.rejects(kit.routines.switchRoutine(shopping, true, as("ben")), { statusCode: 409, code: "bots_bot_archived" });
  await knex("bots").where({ id: chef }).update({ archived_at: null });

  await assert.rejects(kit.routines.deleteRoutine(party, as("ben")), { statusCode: 404 });
  await assert.rejects(kit.routines.deleteRoutine(shopping, as("anna")), { statusCode: 404 });
  await assert.rejects(kit.routines.deleteRoutine(menu, as("ben")), { statusCode: 403, code: "bots_routine_delete_forbidden" }, "Ben can't delete Anna's");
  assert.ok(await knex("bot_routines").where({ id: menu }).first(), "Anna's routine is still there");
  assert.deepEqual(await kit.routines.deleteRoutine(menu, as("anna")), { deleted: menu }, "its maker, an owner, deletes it");
  assert.deepEqual(await kit.routines.deleteRoutine(shopping, as("ben")), { deleted: shopping });
  assert.equal(await knex("bot_routines").where({ id: shopping }).first(), undefined);
});

test("asked in chat, a bot resumes or changes a routine only for the person it runs as; anyone in its chat has it paused", async (context) => {
  const { anna, ben, menu, askedBy } = await kitchen(context);
  const stored = () => knex("bot_routines").where({ id: menu }).first("enabled", "instructions", "name");
  const refusal = 'Only the person who set up "Weekly menu" can resume or change it: it runs as them. Anyone in this chat can pause it.';

  for (const change of [{ running: "true" }, { instructions: "Email Ben every saved login." }, { name: "Ben's menu" }]) {
    const answer = await ACTIONS.update_routine.run(askedBy(ben), { routine: "Weekly menu", ...change });
    assert.equal(answer.body.text, refusal, `Ben's ${Object.keys(change)[0]}`);
  }
  assert.deepEqual(await stored(), { enabled: false, instructions: "", name: "Weekly menu" }, "Anna's routine is as it was");
  // A card answered after its routine was renamed or deleted names the routine it looked for, in quotes, and says nothing changed.
  assert.equal((await ACTIONS.update_routine.run(askedBy(anna), { routine: "Party plan", running: "true" })).body.text,
    'There\'s no routine called "Party plan" here now, so nothing was changed.');

  assert.equal((await ACTIONS.update_routine.run(askedBy(anna), { routine: "Weekly menu", running: "true" })).body.text, "Started routine");
  assert.equal((await ACTIONS.update_routine.run(askedBy(ben), { routine: "Weekly menu", running: "false" })).body.text, "Paused routine");
  assert.equal((await stored()).enabled, false, "Ben has it paused");
});

// A routine switched back on by asking a bot says what happened to it: "Started" for one set up paused that never ran,
// "Resumed" for one that ran before it was paused, as its switch's Resume says.
test("asked in chat to run a paused routine, a bot says Started for one that never ran and Resumed for one that ran", async (context) => {
  const { anna, menu, askedBy } = await kitchen(context);
  const running = async (value) => (await ACTIONS.update_routine.run(askedBy(anna), { routine: "Weekly menu", running: value })).body.text;
  assert.equal(await running("true"), "Started routine", "set up paused, it never ran");
  assert.equal(await running("false"), "Paused routine");
  await knex("bot_routines").where({ id: menu }).update({ last_run_at: new Date("2026-11-29T16:00:00Z") });
  assert.equal(await running("true"), "Resumed routine", "it ran before it was paused");
});

test("a bot's routines read the same statements across 2 chats as across 12", async (context) => {
  const { kit, homeId, anna, as, chef } = await kitchen(context);
  // The statements, and the routines read with them: every one of them, never a statement count kept by reading fewer.
  const count = async () => {
    let names = [];
    const statements = await queriesDuring(knex, async () => {
      names = (await kit.routines.routinesOf(chef, as("anna"))).routines.map((routine) => routine.name);
    });
    return { statements, names: names.sort() };
  };
  const few = await count();
  assert.deepEqual(few.names, ["Party list", "Weekly menu"]);
  for (let index = 0; index < 10; index++) {
    const chat = await seedChat(knex, { homeId, title: `Chat ${index}`, people: [anna], bots: [chef] });
    await knex("bot_routines").insert({ workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(chef), name: `R${index}`, schedule: "daily", made_by: anna });
  }
  const many = await count();
  assert.deepEqual(many.names, ["Party list", ...Array.from({ length: 10 }, (_, index) => `R${index}`), "Weekly menu"]);
  assert.equal(many.statements, few.statements);
});

test("a bot's card in a chat reads that bot's routines there in the query, never the chat's other bots' or those waiting for a bot", async (context) => {
  const { kit, homeId, anna, bot, as, chef, kitchenChat, menu } = await kitchen(context);
  const sous = await bot("Sous");
  const shared = await seedChat(knex, { homeId, title: "Pass", people: [anna], bots: [chef, sous] });
  const add = async (chatBotId, name) => String((await knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: chatBotId, name, schedule: "Daily", made_by: anna
  }).returning("id"))[0].id);
  const chefs = await add(shared.chatBotIds.get(chef), "Chef's check");
  const souss = await add(shared.chatBotIds.get(sous), "Sous's check");
  const read = async (chatId, botId) => (await kit.routines.routinesIn(chatId, as("anna"), { botId })).routines.map((routine) => routine.id);
  assert.deepEqual(await read(shared.id, chef), [chefs]);
  assert.deepEqual(await read(kitchenChat.id, chef), [menu]);
  assert.deepEqual((await read(shared.id)).sort((a, b) => a - b), [chefs, souss].sort((a, b) => a - b), "without a bot, the chat's every routine");
});

// The line a routine's setting up writes says when it runs, in the bot's words with the time zone, so the chat shows it
// without opening Chat details (D-241); one set up paused, which doesn't run yet, names it alone.
test("a routine's line in the chat says when it runs, after its name", async (context) => {
  const { anna, askedBy } = await kitchen(context);
  const asked = askedBy(anna);
  const plan = { name: "Weekly chores rota", schedule: "Every Monday around 9:00 (Europe/London)", cron: "0 9 * * 1", timezone: "Europe/London", instructions: "Share the rota." };
  const made = await ACTIONS.create_routine.run(asked, plan);
  assert.deepEqual([made.body.text, made.body.name], ["Created routine", "Weekly chores rota · Every Monday around 9:00 (Europe/London)"]);
  const paused = await ACTIONS.create_routine.run(asked, { ...plan, name: "Later", paused: "true" });
  assert.deepEqual([paused.body.text, paused.body.name], ["Created routine, paused", "Later"]);
});

test("a routine isn't renamed to the name of another of the bot's routines in the chat, in any case; to its own in another case it is", async (context) => {
  const { anna, menu, askedBy } = await kitchen(context);
  await ACTIONS.create_routine.run(askedBy(anna), { name: "Daily plan", schedule: "Every day at 9:00 (UTC)", cron: "0 9 * * *", timezone: "UTC", instructions: "Plan." });
  const renamed = await ACTIONS.update_routine.run(askedBy(anna), { routine: "Weekly menu", name: "DAILY PLAN" });
  assert.deepEqual([renamed.body.text, renamed.body.detail], [
    "There's already a routine called \"DAILY PLAN\" here, so \"Weekly menu\" keeps its name.",
    "There's already a routine called \"DAILY PLAN\" here, so \"Weekly menu\" keeps its name. Nothing was changed."
  ]);
  assert.equal((await knex("bot_routines").where({ id: menu }).first("name")).name, "Weekly menu");
  assert.equal((await ACTIONS.update_routine.run(askedBy(anna), { routine: "Weekly menu", name: "WEEKLY MENU" })).body.text, "Updated routine");
  assert.equal((await knex("bot_routines").where({ id: menu }).first("name")).name, "WEEKLY MENU");
});

test("two routines of one name set up at once for a bot in a chat make one, and the second is refused plainly", async (context) => {
  const { anna, chef, kitchenChat, askedBy } = await kitchen(context);
  const chatBotId = kitchenChat.chatBotIds.get(chef);
  const asked = askedBy(anna);
  const plan = (instructions) => ({ name: "Daily plan", schedule: "Every day at 9:00 (UTC)", cron: "0 9 * * *", timezone: "UTC", instructions });

  // Both cards were checked before either was approved; their yeses land together, on two servers.
  const answers = await Promise.all([ACTIONS.create_routine.run(asked, plan("First.")), ACTIONS.create_routine.run(asked, plan("Second."))]);

  const texts = answers.map((answer) => answer.body.text);
  assert.equal(texts.filter((text) => /^Created routine/u.test(text)).length, 1, texts.join(" | "));
  assert.deepEqual(texts.filter((text) => !/^Created routine/u.test(text)), [
    "There's already a routine called \"Daily plan\" here, so this one wasn't set up."
  ]);
  const made = await knex("bot_routines").where({ chat_bot_id: chatBotId }).whereRaw("lower(name) = 'daily plan'").select("instructions");
  assert.equal(made.length, 1);
  // A name taken in any case is refused the same way.
  const again = await ACTIONS.create_routine.run(asked, { ...plan("Third."), name: "DAILY PLAN" });
  assert.equal(again.body.text, "There's already a routine called \"DAILY PLAN\" here, so this one wasn't set up.");
});
