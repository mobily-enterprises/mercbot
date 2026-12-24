import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createBotLibrary } from "../../packages/bots/src/server/botLibrary.js";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { plansDuring, queriesAndAnswer, queriesDuring, statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// A bot's Library and the search palette on chats (D-112, R11): what a bot made in every chat the person can open and
// nothing from the others, however old a pin; a page deleted, and a thing pinned, by one of its chat's people, its cards
// marked wherever its file shows; and search across the chats the person can open that aren't archived, each result naming its chat.
// The file store is a recording double (surfaceKit.mjs): which place a page is removed from is checked here, the
// store's own handling of that place with the files.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const FILLERS = 400;
const PAGE_NOT_FOUND = Object.freeze({ statusCode: 404, code: "bots_library_page_not_found", message: "That page isn't in the Library." });

/** Anna and Ben's home: Chef in a public Kitchen of both, in Anna's private Surprise, and in Ben's direct chat. */
async function kitchen(context, options) {
  const kit = await startSurfaces(knex, context, options);
  const home = await seedHome(knex, context);
  const { homeId, anna, ben, bot } = home;
  const chef = await bot("Chef");
  const kitchenChat = await seedChat(knex, { homeId, title: "Kitchen", people: [anna, ben], bots: [chef] });
  const secret = await seedChat(knex, { homeId, kind: "private", title: "Surprise", people: [anna], bots: [chef] });
  const bens = await seedChat(knex, { homeId, direct: { userId: ben, botId: chef } });
  /** Things `botId` made in `chat`, oldest first, and their ids. */
  const made = async (chat, list, botId = chef) => (await knex("messages").insert(list.map(([kind, body]) => ({
    workspace_id: homeId, conversation_id: chat.id, author_bot_id: botId, role: "bot", kind, body: JSON.stringify(body)
  }))).returning("id")).map((row) => String(row.id));
  const fillers = (tag) => Array.from({ length: FILLERS }, (_, index) => ["page", { path: `/files/chat/Pages/${tag}-${index}.md`, title: `Filler ${index}`, summary: "" }]);
  return { kit, ...home, chef, kitchenChat, secret, bens, made, fillers };
}

test("a bot's Library is what it made in the chats the person can open, one entry per path, newest first", async (context) => {
  const { kit, homeId, as, bot, chef, kitchenChat, secret, bens, made } = await kitchen(context);
  const [report] = await made(kitchenChat, [["files", { files: [{ path: "/files/chat/report.xlsx", name: "report.xlsx", size: 4000 }] }]]);
  const [party] = await made(secret, [["page", { path: "/files/chat/Pages/party.md", title: "Party plan", summary: "" }]]);
  const [, guide] = await made(kitchenChat, [
    ["page", { path: "/files/chat/Pages/guide.md", title: "Guide", summary: "Old" }],
    ["page", { path: "/files/chat/Pages/guide.md", title: "Guide", summary: "New" }]
  ]);
  const [chart] = await made(bens, [["chart", { path: "/files/chat/Charts/spend.png", title: "Spend", caption: "" }]]);
  // Another bot's, and Chef's own words: neither is in Chef's Library.
  await made(kitchenChat, [["page", { path: "/files/chat/Pages/other.md", title: "Other's", summary: "" }]], await bot("Other"));
  await seedMessage(knex, { homeId, chatId: kitchenChat.id, botId: chef, body: { text: "Here you go" } });

  const forAnna = (await kit.library.library(chef, as("anna"))).items;
  assert.deepEqual(forAnna.map((item) => [item.kind, item.name, item.messageId]), [
    ["page", "Guide", guide], ["page", "Party plan", party], ["file", "report.xlsx", report]
  ], "never Ben's chat with Chef, which is private and his");
  assert.equal(forAnna[0].summary, "New", "an updated page shows once, newest");
  const forBen = (await kit.library.library(chef, as("ben"))).items;
  assert.deepEqual(forBen.map((item) => item.messageId), [chart, guide, report], "never Anna's private chat's");
  assert.deepEqual([forBen[0].botId, forBen[0].chatId, forAnna[1].chatId], [chef, bens.id, secret.id], "each names its chat, which it opens");
  await assert.rejects(kit.library.library("999999999", as("anna")), { statusCode: 404, code: "bots_bot_not_found", message: "Bot not found." });
});

test("the Library says older things are left out only once there are more than its newest 400", async (context) => {
  const { kit, as, chef, kitchenChat, made, fillers } = await kitchen(context);
  await made(kitchenChat, fillers("edge"));
  const all = await kit.library.library(chef, as("ben"));
  assert.deepEqual([all.items.length, all.older], [FILLERS, false], "exactly 400: every one listed, nothing left out");
  await made(kitchenChat, [["page", { path: "/files/chat/Pages/one-more.md", title: "One more", summary: "" }]]);
  const capped = await kit.library.library(chef, as("ben"));
  assert.deepEqual([capped.items.length, capped.items[0].name, capped.older], [FILLERS, "One more", true], "401: the newest 400, and the oldest left out");
});

test("Pinned keeps a pin older than the Library's newest 400 things, and only the pinned part of it", async (context) => {
  const { kit, as, chef, kitchenChat, made, fillers } = await kitchen(context);
  const [guide, files, pictures] = await made(kitchenChat, [
    ["page", { path: "/files/chat/Pages/pinned.md", title: "Pinned guide", summary: "", pinned: true }],
    ["files", { files: [{ path: "/files/chat/kept.xlsx", name: "kept.xlsx", size: 1, pinned: true }, { path: "/files/chat/loose.xlsx", name: "loose.xlsx", size: 1 }] }],
    ["pictures", { images: [{ path: "/files/chat/Pictures/pinned.png", title: "Pinned picture", caption: "", pinned: true }] }],
    ["chart", { path: "/files/chat/Charts/loose.png", title: "Unpinned chart", caption: "" }],
    ...fillers("pin")
  ]);
  const { items, older } = await kit.library.library(chef, as("ben"));
  assert.deepEqual(items.filter((item) => item.pinned).map((item) => [item.name, item.messageId]), [
    ["Pinned picture", pictures], ["kept.xlsx", files], ["Pinned guide", guide]
  ]);
  assert.equal(items.length, FILLERS + 3, "the newest 400, then only the older pins");
  assert.equal(older, true, "it says older things are left out, so the card never shows the newest 400 as all of them");

  // Anyone who can open its chat unpins one; the answer is the Library again.
  const after = await kit.library.pinItem(chef, { messageId: guide, path: "/files/chat/Pages/pinned.md", pinned: false }, as("ben"));
  assert.deepEqual(after.items.filter((item) => item.pinned).map((item) => item.name), ["Pinned picture", "kept.xlsx"]);
  const again = await kit.library.pinItem(chef, { messageId: files, path: "/files/chat/loose.xlsx", pinned: true }, as("ben"));
  assert.deepEqual(again.items.filter((item) => item.pinned).map((item) => item.name), ["Pinned picture", "kept.xlsx", "loose.xlsx"], "a card's one file");
});

test("pinning refuses what's in a chat the person can't open, another bot's, and what isn't made", async (context) => {
  const { kit, homeId, as, bot, chef, kitchenChat, secret, made } = await kitchen(context);
  const [party] = await made(secret, [["page", { path: "/files/chat/Pages/party.md", title: "Party", summary: "" }]]);
  const [others] = await made(kitchenChat, [["page", { path: "/files/chat/Pages/o.md", title: "O", summary: "" }]], await bot("Other"));
  const words = await seedMessage(knex, { homeId, chatId: kitchenChat.id, botId: chef, body: { text: "Hi" } });
  for (const messageId of [party, others, words, "1; drop"]) {
    await assert.rejects(kit.library.pinItem(chef, { messageId, path: "/files/chat/Pages/party.md", pinned: true }, as("ben")), { statusCode: 404, code: "bots_library_entry_not_found", message: "That isn't in the Library." });
  }
  assert.equal((await kit.library.pinItem(chef, { messageId: party, path: "/files/chat/Pages/party.md", pinned: true }, as("anna"))).items[0].pinned, true);
});

test("deleting a page removes its file from its chat's place, widened, and it is listed and found no more", async (context) => {
  const { kit, homeId, as, chef, kitchenChat, secret, made } = await kitchen(context);
  const pagePath = "/files/chat/Pages/plan.md";
  const [first, picture, newest, kept] = await made(kitchenChat, [
    ["page", { path: pagePath, title: "Gone plan", summary: "First" }],
    ["pictures", { images: [{ path: "/files/chat/Pictures/cake.png", title: "Gone cake", caption: "A cake" }] }],
    ["page", { path: pagePath, title: "Gone plan", summary: "Updated", pinned: true }],
    ["page", { path: "/files/chat/Pages/kept.md", title: "Gone kept", summary: "" }]
  ]);
  const [party] = await made(secret, [["page", { path: "/files/chat/Pages/party.md", title: "Party", summary: "" }]]);
  await assert.rejects(kit.library.deletePage(chef, party, as("ben")), PAGE_NOT_FOUND, "a private chat he can't open");

  const answer = await kit.library.deletePage(chef, newest, as("ben"));
  assert.deepEqual(answer.items.filter((item) => item.chatId === kitchenChat.id).map((item) => item.messageId), [kept, picture], "gone from the Library, pinned or not");
  assert.deepEqual(answer.messages.map((message) => [message.id, message.body.removed]).sort(), [[first, true], [newest, true]], "every card of it in this chat says so");
  const place = { homeId, chatId: kitchenChat.id, chatKind: "public", botId: chef, kind: "chat", widened: true };
  assert.deepEqual(kit.calls.files, [
    { remove: pagePath, place },
    { pathChanged: { homeId, botId: chef, from: pagePath, to: null } }
  ], "its chat's place, reaching the bot's and the home's folders, and its versions and link go too");
  assert.deepEqual((await kit.library.search("Gone", as("ben"))).files.map((file) => file.name), ["Gone kept", "Gone cake"], "search finds it no more");

  await assert.rejects(kit.library.deletePage(chef, newest, as("ben")), PAGE_NOT_FOUND, "deleted once");
  await assert.rejects(kit.library.deletePage(chef, picture, as("ben")), PAGE_NOT_FOUND, "only pages are deleted here");
  await assert.rejects(kit.library.deletePage(chef, "1; drop", as("ben")), PAGE_NOT_FOUND);
});

test("a page in the bot's folder is marked in every chat the bot made it in; the shared folder's across the home only", async (context) => {
  const { kit, anna, as, bot, chef, kitchenChat, secret, bens, made } = await kitchen(context);
  const botCard = { path: "/files/bot/Pages/plan.html", title: "Plan", summary: "" };
  const other = await bot("Other");
  const [here] = await made(kitchenChat, [["page", botCard]]);
  const [inSecret] = await made(secret, [["page", botCard]]);
  const [inBens] = await made(bens, [["page", botCard]]);
  const [othersCard] = await made(kitchenChat, [["page", botCard]], other);
  const answer = await kit.library.deletePage(chef, here, as("anna"));
  assert.deepEqual(answer.messages.map((message) => message.id), [here], "it answers the cards in this chat");
  const marked = async (ids) => (await knex("messages").whereIn("id", ids).orderBy("id")).map((row) => [String(row.id), row.body.removed === true]);
  assert.deepEqual(await marked([here, inSecret, inBens, othersCard]), [[here, true], [inSecret, true], [inBens, true], [othersCard, false]],
    "another bot's card names another bot's file");

  const sharedCard = { path: "/files/shared/Pages/rota.html", title: "Rota", summary: "" };
  const [mine] = await made(kitchenChat, [["page", sharedCard]]);
  const [othersShared] = await made(kitchenChat, [["page", sharedCard]], other);
  const elsewhere = await seedHome(knex, context, { name: "Elsewhere" });
  const stranger = await elsewhere.bot("Stranger");
  const theirChat = await seedChat(knex, { homeId: elsewhere.homeId, title: "Theirs", people: [anna], bots: [stranger] });
  const [anotherHome] = (await knex("messages").insert({
    workspace_id: elsewhere.homeId, conversation_id: theirChat.id, author_bot_id: stranger, role: "bot", kind: "page", body: JSON.stringify(sharedCard)
  }).returning("id")).map((row) => String(row.id));
  await kit.library.deletePage(chef, mine, as("ben"));
  assert.deepEqual(await marked([mine, othersShared, anotherHome]), [[mine, true], [othersShared, true], [anotherHome, false]]);
});

test("a pin that lands after a delete keeps the card's Deleted mark", async (context) => {
  const { kit, as, chef, kitchenChat, made } = await kitchen(context);
  const [page] = await made(kitchenChat, [["page", { path: "/files/chat/Pages/race.md", title: "Race", summary: "" }]]);
  const { records } = kit;
  const raced = createBotLibrary({
    records: {
      ...records,
      messages: {
        ...records.messages,
        async messageById(...read) {
          const message = await records.messages.messageById(...read);
          await records.messages.markPageRemoved({ conversationId: kitchenChat.id }, message.body.path, kitchenChat.id, as("anna"));
          return message;
        }
      }
    },
    apps: { apps: { searchViews: async () => [] } },
    files: { store: null }
  });
  await raced.pinItem(chef, { messageId: page, path: "/files/chat/Pages/race.md", pinned: true }, as("anna"));
  const { body } = await knex("messages").where({ id: page }).first();
  assert.deepEqual([body.pinned, body.removed], [true, true]);
});

// Search (D-36, D-46) on chats: the chats the person can open that aren't archived; a private chat only for its people
// (a chat with a bot and a chat between two people too), never another home's; each hit names its chat (a direct chat by
// its bot, a chat between two people by the other person).
test("search finds messages, made things and views in the chats the person can open, each naming its chat", async (context) => {
  const views = [{ name: "zqx tracker", slug: "zqx-tracker" }];
  const { kit, homeId, anna, ben, carla, as, chef, kitchenChat, secret, bens, made } = await kitchen(context, { views });
  const word = "zqx";
  const said = {
    kitchen: await seedMessage(knex, { homeId, chatId: kitchenChat.id, userId: anna, body: { text: `The kitchen's ${word}` } }),
    secret: await seedMessage(knex, { homeId, chatId: secret.id, userId: anna, body: { text: `The surprise ${word}` } }),
    bens: await seedMessage(knex, { homeId, chatId: bens.id, botId: chef, body: { text: `Ben's ${word}` } })
  };
  const archived = await seedChat(knex, { homeId, title: "Old", people: [anna, ben], bots: [chef] });
  await knex("conversations").where({ id: archived.id }).update({ archived_at: new Date() });
  await seedMessage(knex, { homeId, chatId: archived.id, userId: anna, body: { text: `An archived ${word}` } });
  const elsewhere = await seedHome(knex, context, { name: "Elsewhere" });
  const theirs = await seedChat(knex, { homeId: elsewhere.homeId, title: "Theirs", people: [anna], bots: [await elsewhere.bot("Stranger")] });
  await seedMessage(knex, { homeId: elsewhere.homeId, chatId: theirs.id, userId: anna, body: { text: `Another home's ${word}` } });
  const [report] = await made(secret, [["files", { files: [{ path: "/files/chat/zqx-report.xlsx", name: "zqx report.xlsx", size: 4 }] }]]);
  // Anna and Ben's own chat, the pair kept lower id first.
  const [low, high] = [anna, ben].sort((a, b) => a - b);
  const [pair] = await knex("conversations").insert({ workspace_id: homeId, kind: "private", direct_user_id: low, direct_person_id: high, made_by: anna }).returning("id");
  await knex("chat_people").insert([anna, ben].map((userId) => ({ conversation_id: pair.id, workspace_id: homeId, user_id: userId })));
  said.pair = await seedMessage(knex, { homeId, chatId: String(pair.id), userId: ben, body: { text: `Between us ${word}` } });
  const nameOf = async (id) => (await knex("users").where({ id }).first("display_name")).display_name;

  const forAnna = await kit.library.search(word, as("anna"));
  const hits = (result) => result.messages.map((message) => message.id).sort();
  assert.deepEqual(hits(forAnna), [said.kitchen, said.secret, said.pair].sort(), "never Ben's chat with Chef, an archived chat or another home's");
  const kitchenHit = forAnna.messages.find((message) => message.id === said.kitchen);
  assert.deepEqual(kitchenHit, {
    id: said.kitchen, chatId: kitchenChat.id, chatName: "Kitchen", chatKind: "public", role: "user", authorName: "you",
    text: `The kitchen's ${word}`, createdAt: kitchenHit.createdAt
  });
  assert.equal(forAnna.messages.find((message) => message.id === said.pair).chatName, await nameOf(ben), "their chat, by the other person");
  assert.deepEqual(forAnna.files.map((file) => [file.kind, file.name]), [["view", "zqx tracker"], ["file", "zqx report.xlsx"]], "views first");
  assert.deepEqual([forAnna.files[1].messageId, forAnna.files[1].botName, forAnna.files[1].chatName], [report, "Chef", "Surprise"]);

  const forBen = await kit.library.search(word, as("ben"));
  assert.deepEqual(hits(forBen), [said.kitchen, said.bens, said.pair].sort(), "never Anna's private chat's");
  assert.equal(forBen.messages.find((message) => message.id === said.bens).chatName, "Chef", "his own direct chat, by its bot");
  assert.equal(forBen.messages.find((message) => message.id === said.bens).authorName, "Chef");
  assert.equal(forBen.messages.find((message) => message.id === said.pair).chatName, await nameOf(anna), "their chat, by the other person");
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: carla, role_sid: "member", status: "active" });
  const forCarla = await kit.library.search(word, memberOptions({ userId: carla, homeId }));
  assert.deepEqual(hits(forCarla), [said.kitchen], "a third person finds neither direct chat");
  assert.equal(forBen.messages.find((message) => message.id === said.kitchen).authorName, await nameOf(anna), "another's message, by their name");
  assert.deepEqual(forBen.files.map((file) => file.kind), ["view"], "nor its files");
});

test("the palette finds the routines whose name has the typed letters in order, in the chats the person can open", async (context) => {
  const { kit, homeId, anna, as, chef, kitchenChat, secret } = await kitchen(context);
  const routine = async (chat, name, enabled) => String((await knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(chef), name, schedule: "Every day at 08:00", made_by: anna, enabled
  }).returning("id"))[0].id);
  const news = await routine(kitchenChat, "Morning news", true);
  const party = await routine(secret, "Party countdown", false);
  await routine(kitchenChat, "Weekly 100% check", true);
  // "mnn": M-orni-n-g n-ews; "pty": P-ar-t-y; "rn" is in both, the earlier first letter first.
  assert.deepEqual((await kit.library.search("mnn", as("anna"))).routines, [
    { id: news, name: "Morning news", schedule: "Every day at 08:00", botId: chef, botName: "Chef", chatId: kitchenChat.id, chatName: "Kitchen" }
  ]);
  assert.deepEqual((await kit.library.search("PTY", as("anna"))).routines, [
    { id: party, name: "Party countdown", schedule: "Paused", botId: chef, botName: "Chef", chatId: secret.id, chatName: "Surprise" }
  ]);
  assert.deepEqual((await kit.library.search("o", as("anna"))).routines.map((entry) => entry.name), ["Morning news", "Party countdown"], "earliest first letter first");
  assert.deepEqual((await kit.library.search("o", as("ben"))).routines.map((entry) => entry.id), [news], "never a private chat's he isn't in");
  assert.deepEqual((await kit.library.search("0%", as("anna"))).routines.map((entry) => entry.name), ["Weekly 100% check"], "a typed % is a letter, not a wildcard");
  assert.deepEqual((await kit.library.search("n%s", as("anna"))).routines, []);
  const opened = await statementsDuring(knex, async () => { assert.deepEqual((await kit.library.search("", as("anna"))).routines, []); }, /bot_routines/u);
  assert.equal(opened.length, 0, "opening the palette reads no routines");
});

test("typed search answers the 20 routines whose letters come earliest, in the same statements with 300 routines as with 3", async (context) => {
  const { kit, homeId, anna, as, chef, kitchenChat } = await kitchen(context);
  const seat = kitchenChat.chatBotIds.get(chef);
  const grow = (from, count) => knex("bot_routines").insert(Array.from({ length: count }, (_, index) => ({
    workspace_id: homeId, chat_bot_id: seat, name: `Report ${String(from + index).padStart(3, "0")}`, schedule: "Every day at 08:00", made_by: anna, enabled: true
  })));
  await grow(0, 3);
  const searched = async () => {
    const { answer, queries: statements } = await queriesAndAnswer(knex, () => kit.library.search("rpt", as("anna")));
    return { names: answer.routines.map((entry) => entry.name), statements };
  };
  const few = await searched();
  assert.deepEqual(few.names, ["Report 000", "Report 001", "Report 002"]);
  await grow(3, 297);
  const many = await searched();
  assert.deepEqual(many.names, Array.from({ length: 20 }, (_, index) => `Report ${String(index).padStart(3, "0")}`));
  assert.equal(many.statements, few.statements, "the same statements");
});

test("search reads the same statements finding 2 things as finding its most, in a home of 5 chats or of 30", async (context) => {
  const { kit, homeId, anna, ben, as, chef, made } = await kitchen(context);
  const grow = async (count) => {
    for (let index = 0; index < count; index++) {
      const chat = await seedChat(knex, { homeId, title: `Chat ${index}`, people: [anna, ben], bots: [chef] });
      await seedMessage(knex, { homeId, chatId: chat.id, userId: ben, body: { text: `qzk ${index}` } });
      await made(chat, [["page", { path: `/files/chat/Pages/qzk-${index}.md`, title: `qzk ${index}`, summary: "" }]]);
    }
  };
  await grow(2);
  const count = () => queriesDuring(knex, () => kit.library.search("qzk", as("anna")));
  const few = await count();
  await grow(25);
  assert.equal(await count(), few);
});

test("a card rewritten in every chat of its bot answers each card the person reads with its chat", async (context) => {
  const { kit, homeId, as, chef, kitchenChat, secret, bens, made } = await kitchen(context);
  const card = { slug: "weekly-plan", title: "Weekly plan" };
  const [inKitchen] = await made(kitchenChat, [["template", card]]);
  const [inSecret] = await made(secret, [["template", card]]);
  const [inBens] = await made(bens, [["template", card]]);
  const answered = await kit.records.messages.rewriteCards({ botId: chef, kind: "template", slug: "weekly-plan", homeId }, { merge: { published: false } }, as("ben"));
  // Every card changed; Ben reads the Kitchen's and his direct chat's, not Anna's private one's.
  assert.deepEqual((await knex("messages").whereIn("id", [inKitchen, inSecret, inBens]).orderBy("id")).map((row) => row.body.published), [false, false, false]);
  assert.deepEqual(answered.map((message) => [message.id, message.chatId]), [[inKitchen, String(kitchenChat.id)], [inBens, String(bens.id)]]);
});

test("rewriting a card reads its bot's cards with that slug alone, through ix_messages_bot_card_slug, beside 900 other template cards", async (context) => {
  const { kit, homeId, as, bot, chef, kitchenChat, secret, bens, made } = await kitchen(context);
  const card = (slug) => ["template", { slug, title: slug }];
  await made(kitchenChat, [card("weekly-plan")]);
  await made(secret, [card("weekly-plan")]);
  await made(bens, [card("weekly-plan")]);
  /** The reads rewriteCards sends that choose its cards by slug, with their plans. */
  const slugReads = async () => (await plansDuring(knex, () => kit.records.messages.rewriteCards(
    { botId: chef, kind: "template", slug: "weekly-plan", homeId }, { merge: { published: false } }, as("ben")
  ))).filter((plan) => /->> 'slug'/u.test(plan.sql));
  const few = await slugReads();
  // Chef's other templates in every chat, and another bot's with the same slug.
  await made(kitchenChat, Array.from({ length: 300 }, (_, index) => card(`kitchen-${index}`)));
  await made(bens, Array.from({ length: 300 }, (_, index) => card(`bens-${index}`)));
  await made(kitchenChat, Array.from({ length: 300 }, () => card("weekly-plan")), await bot("Baker"));
  // The planner reads the table as it is now, as a live database's statistics would say, never as autovacuum last saw it.
  await knex.raw("analyze messages");
  const many = await slugReads();
  assert.equal(many.length, 1, "one read chooses the cards");
  // The same rows read beside 900 other template cards as beside none: the 3 matching cards, through the index there.
  // (Beside none, any index of the home reads the same 3, so which the planner takes there proves nothing.)
  assert.equal(few[0].rowsRead, 3);
  assert.deepEqual({ indexes: [...many[0].indexes], rowsRead: many[0].rowsRead }, { indexes: ["ix_messages_bot_card_slug"], rowsRead: 3 });
});

test("in an archived chat, a Library entry is neither pinned nor deleted, and nothing changes", async (context) => {
  const { kit, as, chef, kitchenChat, made } = await kitchen(context);
  const [page] = await made(kitchenChat, [["page", { path: "/files/chat/Pages/old.md", title: "Old plan", summary: "" }]]);
  await knex("conversations").where({ id: kitchenChat.id }).update({ archived_at: knex.fn.now() });
  await assert.rejects(kit.library.pinItem(chef, { messageId: page, path: "/files/chat/Pages/old.md", pinned: true }, as("ben")), { statusCode: 409, code: "bots_chat_archived" });
  await assert.rejects(kit.library.deletePage(chef, page, as("ben")), { statusCode: 409, code: "bots_chat_archived" });
  const { body } = await knex("messages").where({ id: page }).first();
  assert.deepEqual([body.pinned, body.removed], [undefined, undefined]);
  assert.deepEqual(kit.calls.files, [], "no file was removed");
});

test("a home member who isn't in a public room can't delete its page or pin its things: 403 bots_chat_join_first, the file stays", async (context) => {
  const { kit, homeId, carla, as, chef, kitchenChat, made } = await kitchen(context);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: carla, role_sid: "member", status: "active" });
  const [page] = await made(kitchenChat, [["page", { path: "/files/shared/Pages/rota.md", title: "Rota", summary: "" }]]);
  assert.deepEqual((await kit.library.library(chef, as("carla"))).items.map((item) => item.messageId), [page], "she reads the room's Library");

  const joinFirst = { statusCode: 403, code: "bots_chat_join_first", message: "Join this room to change its Library." };
  await assert.rejects(kit.library.pinItem(chef, { messageId: page, path: "/files/shared/Pages/rota.md", pinned: true }, as("carla")), joinFirst);
  await assert.rejects(kit.library.deletePage(chef, page, as("carla")), joinFirst);
  const { body } = await knex("messages").where({ id: page }).first();
  assert.deepEqual([body.pinned, body.removed], [undefined, undefined]);
  assert.deepEqual(kit.calls.files, [], "no file was removed");
});

test("each Library entry says whether the person is one of its chat's people, so the card offers Pin and Delete only then", async (context) => {
  const { kit, homeId, carla, as, chef, kitchenChat, secret, made } = await kitchen(context);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: carla, role_sid: "member", status: "active" });
  const [rota] = await made(kitchenChat, [["page", { path: "/files/shared/Pages/rota.md", title: "Rota", summary: "" }]]);
  const [party] = await made(secret, [["page", { path: "/files/chat/Pages/party.md", title: "Party plan", summary: "" }]]);
  const seats = async (who) => (await kit.library.library(chef, as(who))).items.map((item) => [item.messageId, item.inChat]);
  assert.deepEqual(await seats("carla"), [[rota, false]], "she reads the public Kitchen without being in it");
  assert.deepEqual(await seats("anna"), [[party, true], [rota, true]], "Anna is in both");
});

test("whether the person is in each entry's chat is read once, however many chats the things were made in", async (context) => {
  const { kit, homeId, anna, ben, as, chef, kitchenChat, made } = await kitchen(context);
  await made(kitchenChat, [["page", { path: "/files/chat/Pages/rota.md", title: "Rota", summary: "" }]]);
  const read = () => queriesAndAnswer(knex, () => kit.library.library(chef, as("ben")));
  await read();
  const one = await read();
  // Twelve more public rooms with Chef, Ben in every other one, Chef having made a page in each.
  for (let index = 0; index < 12; index += 1) {
    const room = await seedChat(knex, { homeId, title: `Room ${index}`, people: index % 2 ? [anna] : [anna, ben], bots: [chef] });
    await made(room, [["page", { path: `/files/chat/Pages/room-${index}.md`, title: `Room ${index}`, summary: "" }]]);
  }
  const many = await read();
  const seats = many.answer.items.map((item) => item.inChat);
  assert.deepEqual([seats.length, seats.filter(Boolean).length], [13, 7], "the Kitchen and six of the rooms are Ben's");
  assert.equal(many.queries, one.queries);
});

test("what is pinned in a room is read in one go for the chat, whatever its bots, and never another chat's pins", async (context) => {
  const { kit, homeId, anna, ben, as, bot, chef, secret, made } = await kitchen(context);
  /** A room of `count` bots, each having made a pinned page and an unpinned one there. */
  const roomOf = async (title, count) => {
    const bots = [chef, ...(await Promise.all(Array.from({ length: count - 1 }, (_, at) => bot(`${title} ${at}`))))];
    const room = await seedChat(knex, { homeId, title, people: [anna, ben], bots });
    for (const [at, botId] of bots.entries()) {
      await made(room, [
        ["page", { path: `/files/chat/Pages/${title}-${at}.md`, title: `${title} ${at}`, summary: "", pinned: true }],
        ["page", { path: `/files/chat/Pages/${title}-loose-${at}.md`, title: "Loose", summary: "" }]
      ], botId);
    }
    return room;
  };
  const small = await roomOf("Small", 2);
  const big = await roomOf("Big", 10);
  await made(secret, [["page", { path: "/files/chat/Pages/secret.md", title: "Secret", summary: "", pinned: true }]]);

  const { items } = await kit.library.pinnedIn(small.id, as("ben"));
  assert.deepEqual(items.map((item) => [item.name, item.chatId, item.pinned]), [["Small 1", small.id, true], ["Small 0", small.id, true]]);
  assert.equal(items[1].botId, chef, "each names the bot that made it");
  const reads = (chatId) => queriesDuring(knex, () => kit.library.pinnedIn(chatId, as("ben")));
  assert.equal(await reads(big.id), await reads(small.id), "the same reads for 10 bots as for 2");
  await assert.rejects(kit.library.pinnedIn(secret.id, as("ben")), { statusCode: 404 }, "a chat Ben can't open");
});

test("search for files alone reads no routines and no messages' words", async (context) => {
  const { kit, homeId, ben, as, kitchenChat, made } = await kitchen(context);
  await seedMessage(knex, { homeId, chatId: kitchenChat.id, userId: ben, body: { text: "qzk plan" } });
  await made(kitchenChat, [["page", { path: "/files/chat/Pages/qzk.md", title: "qzk", summary: "" }]]);
  const wordsOrRoutines = /->> 'text' ilike|from "bot_routines"/u;
  let found = null;
  const statements = await statementsDuring(knex, async () => { found = await kit.library.search("qzk", as("anna"), { only: "files" }); }, wordsOrRoutines);
  assert.deepEqual([statements.length, found.files.map((file) => file.name), found.messages, found.routines], [0, ["qzk"], [], []]);
  const everything = await kit.library.search("qzk", as("anna"));
  assert.deepEqual(everything.messages.map((message) => message.text), ["qzk plan"], "without it, messages too");
  await assert.rejects(kit.library.search("qzk", as("anna"), { only: "chairs" }), { statusCode: 400, code: "bots_search_only_unknown" });
});
