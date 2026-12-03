import assert from "node:assert/strict";
import test, { after } from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "./surfaceKit.mjs";

// The lists the chat's screens read as they open (src/components/mercbot): a bot card's Library (useBotLibrary.js), read
// again as the open chat moves on, and a chat's routines in its details (MercbotChatDetails.vue). Each reads the same
// statements for a long history as for a short one.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** Anna and Ben's home with Chef in their public Kitchen. */
async function kitchen(context) {
  const kit = await startSurfaces(knex, context);
  const home = await seedHome(knex, context);
  const chef = await home.bot("Chef");
  const kitchenChat = await seedChat(knex, { homeId: home.homeId, title: "Kitchen", people: [home.anna, home.ben], bots: [chef] });
  return { kit, ...home, chef, kitchenChat };
}

test("a bot's Library reads the same statements for 410 made things as for 1,200, and one more than for 5: its older pins", async (context) => {
  const { kit, homeId, as, chef, kitchenChat } = await kitchen(context);
  let made = 0;
  /** `count` pages Chef made in the Kitchen, newer than every one before; the first `pinned` of them pinned. */
  const make = async (count, pinned = 0) => {
    await knex("messages").insert(Array.from({ length: count }, (_, index) => {
      made += 1;
      return {
        workspace_id: homeId, conversation_id: kitchenChat.id, author_bot_id: chef, role: "bot", kind: "page",
        body: JSON.stringify({ path: `/files/chat/Pages/page-${made}.html`, title: `Page ${made}`, summary: "", ...(index < pinned ? { pinned: true } : {}) })
      };
    }));
  };
  const read = async () => {
    let items = null;
    const statements = await queriesDuring(knex, async () => { ({ items } = await kit.library.library(chef, as("ben"))); });
    return { statements, items };
  };
  await read();

  await make(5, 1);
  const few = await read();
  assert.equal(few.items.length, 5);
  await make(405);
  const full = await read();
  assert.deepEqual([full.items.length, full.items.filter((item) => item.pinned).length], [401, 1], "its newest 400, and the pin older than them");
  await make(790, 30);
  const long = await read();
  assert.deepEqual([long.items.length, long.items.filter((item) => item.pinned).length], [431, 31], "its newest 400, and the 31 pins older than them");
  assert.deepEqual([full.statements, long.statements], [few.statements + 1, few.statements + 1]);
});

test("a chat's routines read the same statements for 1 routine of 1 bot as for 43 of 6 bots and none", async (context) => {
  const { kit, homeId, anna, as, bot, chef, kitchenChat } = await kitchen(context);
  const routine = (columns, index) => ({ workspace_id: homeId, name: `Routine ${index}`, schedule: "Daily", made_by: anna, ...columns });
  await knex("bot_routines").insert(routine({ chat_bot_id: kitchenChat.chatBotIds.get(chef) }, 0));
  const read = async () => {
    let routines = null;
    const statements = await queriesDuring(knex, async () => { ({ routines } = await kit.routines.routinesIn(kitchenChat.id, as("ben"))); });
    return { statements, routines };
  };
  await read();
  const few = await read();
  assert.equal(few.routines.length, 1);

  const seats = [];
  for (let index = 1; index <= 5; index += 1) {
    const botId = await bot(`Helper ${index}`);
    const [seat] = await knex("chat_bots").insert({ conversation_id: kitchenChat.id, workspace_id: homeId, bot_id: botId, position: index }).returning("id");
    seats.push(String(seat.id));
  }
  await knex("bot_routines").insert([
    ...Array.from({ length: 39 }, (_, index) => routine({ chat_bot_id: seats[index % seats.length] }, index + 1)),
    ...Array.from({ length: 3 }, (_, index) => routine({ conversation_id: kitchenChat.id }, index + 40))
  ]);
  const many = await read();
  assert.deepEqual([many.routines.length, many.routines.filter((entry) => entry.waitingForBot).length], [43, 3]);
  assert.equal(many.statements, few.statements);
});
