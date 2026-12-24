import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { seedChat, seedChats } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { bootServer, serverQueriesDuring, signUp } from "./characterization/http.mjs";
import { forget, seedBot, seedHome } from "./characterization/seed.mjs";

// A bot's notes on its card (D-305), over HTTP through the booted server: a person reads those of the chats they can
// open (every public room's, a private chat's only when they're in it), newest first, each with the chat it was learned
// in; the bot's maker and the home's owners and admins remove one, anyone else is refused with 403, and an id that is
// no note's, or no id at all, is 404. Pat owns the home and made Chef, Kim is a member and Ada an admin.

let app;
let knex;
let pat;
let kim;
let ada;
const homes = [];

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  kim = await signUp(app, knex, "kim");
  ada = await signUp(app, knex, "ada");
});

after(async () => {
  await app?.close();
  await forget(knex, homes, [pat, kim, ada]);
  await knex?.destroy();
});

/**
 * A home of Pat's with Kim and Ada in it (Ada its admin), Chef, a public room only Pat is in and a private chat of Pat
 * and Ada, Chef's note in each (the room's first, so the private chat's is the newest), and Chef's notes' address.
 */
async function chefsHome() {
  const home = await seedHome(knex, pat.id, [kim.id, ada.id]);
  homes.push(home);
  await knex("workspace_memberships").where({ workspace_id: home.id, user_id: ada.id }).update({ role_sid: "admin" });
  const chef = String((await seedBot(knex, home, pat.id, { name: "Chef" })).id);
  const room = String((await seedChat(knex, { homeId: home.id, kind: "public", title: "Kitchen", people: [pat.id], bots: [chef] })).id);
  const secret = String((await seedChat(knex, { homeId: home.id, kind: "private", title: "Party plans", people: [pat.id, ada.id], bots: [chef] })).id);
  const [, party] = await knex("bot_notes").insert([
    { workspace_id: home.id, bot_id: chef, conversation_id: room, text: "The oven runs hot" },
    { workspace_id: home.id, bot_id: chef, conversation_id: secret, text: "The party is a surprise for Kim" }
  ]).returning("id");
  return { home, chef, room, secret, partyNote: String(party.id), url: `${home.url}/bots/${chef}/notes` };
}

/** The notes' texts and where each was learned, as a card's read answered them. */
const listed = (answer) => answer.body.notes.map((note) => [note.text, note.learnedIn.name]);

test("a member reads a public room's notes but not those of a private chat they aren't in", async () => {
  const { url } = await chefsHome();
  const answer = await kim.get(url);
  assert.equal(answer.status, 200);
  assert.deepEqual([listed(answer), answer.body.canRemove], [[["The oven runs hot", "Kitchen"]], false]);
});

test("someone in the private chat reads its note too, newest first", async () => {
  const { url } = await chefsHome();
  const answer = await ada.get(url);
  assert.deepEqual([answer.status, listed(answer), answer.body.canRemove], [
    200, [["The party is a surprise for Kim", "Party plans"], ["The oven runs hot", "Kitchen"]], true
  ]);
});

test("a member doesn't read a public room's note made from a private chat they aren't in", async () => {
  const { url, home, chef, room, secret } = await chefsHome();
  await knex("bot_notes").insert({ workspace_id: home.id, bot_id: chef, conversation_id: room, text: "Kim's cake is chocolate", source_chat_ids: [secret] });
  const answer = await kim.get(url);
  assert.deepEqual([answer.status, listed(answer)], [200, [["The oven runs hot", "Kitchen"]]]);
});

test("a member who didn't make the bot can't remove its note, and it stays", async () => {
  const { url, home, chef } = await chefsHome();
  const [roomNote] = await knex("bot_notes").where({ bot_id: chef, text: "The oven runs hot" }).pluck("id");
  const refused = await kim.delete(`${url}/${roomNote}`);
  assert.deepEqual([refused.status, refused.body.code, refused.body.error], [
    403, "bots_notes_remove_forbidden", "Only the person who made Chef and the home's owners and admins can remove its notes."
  ]);
  assert.equal(Number((await knex("bot_notes").where({ workspace_id: home.id }).count("* as held"))[0].held), 2);
});

test("an admin removes a note, and it's gone from the card", async () => {
  const { url, partyNote } = await chefsHome();
  const removed = await ada.delete(`${url}/${partyNote}`);
  assert.deepEqual([removed.status, removed.body], [200, { removed: partyNote }]);
  assert.deepEqual(listed(await ada.get(url)), [["The oven runs hot", "Kitchen"]]);
});

test("the bot's maker removes its note, though only a member of the home", async () => {
  const { home, room } = await chefsHome();
  const baker = String((await seedBot(knex, home, kim.id, { name: "Baker" })).id);
  const [note] = await knex("bot_notes").insert({ workspace_id: home.id, bot_id: baker, conversation_id: room, text: "Proof the dough overnight" }).returning("id");
  const removed = await kim.delete(`${home.url}/bots/${baker}/notes/${note.id}`);
  assert.deepEqual([removed.status, removed.body], [200, { removed: String(note.id) }]);
  assert.deepEqual(await knex("bot_notes").where({ bot_id: baker }).pluck("text"), []);
});

test("another bot's note, through the address of a bot whose maker asks, is not found, and stays", async () => {
  const { home, room, chef } = await chefsHome();
  const baker = String((await seedBot(knex, home, kim.id, { name: "Baker" })).id);
  const chefsNote = String((await knex("bot_notes").where({ bot_id: chef, text: "The oven runs hot" }).first("id")).id);
  // Kim made Baker and may remove Baker's notes, never Chef's (Pat's bot) by naming Chef's note under Baker.
  const answer = await kim.delete(`${home.url}/bots/${baker}/notes/${chefsNote}`);
  assert.deepEqual([answer.status, answer.body.code], [404, "bots_note_not_found"]);
  assert.deepEqual(await knex("bot_notes").where({ id: chefsNote }).pluck("text"), ["The oven runs hot"]);
  assert.ok(room, "Chef's note was learned in the Kitchen");
});

test("an id that is no note of the bot's is not found", async () => {
  const { url } = await chefsHome();
  for (const noteId of ["999999999", "abc", "1.5", "9999999999999999999"]) {
    const answer = await ada.delete(`${url}/${noteId}`);
    assert.deepEqual([answer.status, answer.body.code], [404, "bots_note_not_found"], noteId);
  }
});

test("a removal with no id at all is not found, and every note stays", async () => {
  const { url, home } = await chefsHome();
  const answer = await ada.delete(`${url}/`);
  assert.deepEqual([answer.status, answer.body.code], [404, "bots_note_not_found"]);
  assert.equal(Number((await knex("bot_notes").where({ workspace_id: home.id }).count("* as held"))[0].held), 2);
});

test("a card's read of the notes is the same number of statements for 2 notes in 1 chat as for 40 in 20", async () => {
  const { home, chef, url } = await chefsHome();
  const countAt = async (chatCount) => {
    await knex("bot_notes").where({ bot_id: chef }).delete();
    const chats = await seedChats(knex, home.id, Array.from({ length: chatCount }, (_, at) => ({ kind: "public", title: `Room ${at}`, people: [pat.id] })));
    await knex("bot_notes").insert(chats.flatMap((chatId) => [1, 2].map((at) => ({ workspace_id: home.id, bot_id: chef, conversation_id: chatId, text: `Note ${at} of ${chatId}` }))));
    let answer;
    const statements = await serverQueriesDuring(async () => {
      answer = await pat.get(url);
    });
    assert.equal(answer.body.notes.length, chatCount * 2);
    return statements;
  };
  const few = await countAt(1);
  const many = await countAt(20);
  assert.equal(many, few);
});
