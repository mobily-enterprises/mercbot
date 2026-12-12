import assert from "node:assert/strict";
import { botsOf, homeOfPeople, startChatTurns } from "./botDoubles.mjs";
import { seedChat } from "./chatFixtures.mjs";

// Bots asking bots (D-46, O22) on the test database, for the request tests (tests/server/botRequest*.integration.test.js):
// Pat's home with Pat's bots and the chat a request is asked from, the turns stepped until every request settles, and what
// the asking chat shows.

/**
 * Pat's home with Pat's bots of `names` (`${name} ${tag}`), and the turns, whose model is `options.reply`. The asking
 * chat is Pat's direct chat with the first bot, or, with `together`, a room of Pat and the first bot, where Pat names
 * it. A bot in the chat is mentioned, never asked (D-124), so in the room each bot asked with `askBot` takes a seat
 * there once asked (the test seats it: an asked bot never joins the asking chat by itself, D-197, D-291), so it can
 * pass the job on. `options.shared`, the parts its file started once (startChatTurnsOnce), goes to startChatTurns.
 */
export async function askingChat(context, names, { together = false, ...options }) {
  // In the room, the asked bot is seated before its step can be claimed: this server starts the step at once
  // (botRequests.js), and it would otherwise run before the test has seated the bot there.
  let seating = Promise.resolve();
  const records = !together ? options.records : (given) => {
    const inner = options.records ? options.records(given) : given;
    const claimRequest = async (...args) => {
      await seating;
      return inner.work.claimRequest(...args);
    };
    return { ...inner, work: { ...inner.work, claimRequest } };
  };
  const kit = await startChatTurns(context, { ...options, records });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const tag = Date.now().toString(36);
  const ids = await botsOf(kit, homeId, pat, names.map((key) => `${key} ${tag}`));
  const bots = Object.fromEntries(names.map((key, index) => [key, { id: ids[index] }]));
  const { id: chat, chatBotIds } = together
    ? await seedChat(kit.knex, { homeId, people: [pat], bots: ids.slice(0, 1) })
    : await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: ids[0] } });
  const seats = [...chatBotIds.values()];
  /** Pat says `text` to the first bot in the asking chat, and it answers. */
  async function ask(text) {
    const options = kit.as(pat, homeId);
    const sent = await kit.turns.chat.sendMessage(chat, { text: together ? `<@bot:${ids[0]}> ${text}` : text, clientId: `r-${Date.now()}-${Math.random()}` }, options);
    await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, options);
  }
  /**
   * A turn's ask_bot of the bot `key`; in the room, the bot asked then takes its seat there (added to `seats`), and with
   * `leads` leads the room, before its step starts.
   */
  async function askBot(tools, key, brief, { leads = false } = {}) {
    let seated = null;
    seating = new Promise((resolve) => (seated = resolve));
    try {
      const result = await tools.askBot.execute({ bot: `${key} ${tag}`, brief });
      if (together && result.status === "asked") {
        const [seat] = await kit.knex("chat_bots")
          .insert({ conversation_id: chat, workspace_id: homeId, bot_id: bots[key].id, position: seats.length })
          .returning("id");
        seats.push(String(seat.id));
        if (leads) await kit.knex("conversations").where({ id: chat }).update({ lead_chat_bot_id: seats.at(-1) });
      }
      return result;
    } finally {
      seated();
    }
  }
  return { ...kit, homeId, pat, bots, chat, seats, ask, askBot, as: kit.as(pat, homeId), name: (key) => `${key} ${tag}` };
}

// Every due step runs until nothing is left to do. A step due later (a retry, the pause before the next turn, a lease
// running out), at its real length (REQUEST_LIMITS), comes due on the requests' clock, which the test moves: their times
// (run_after, lease_until and deadline_at, read against the database's now() by botRequests.js's claim) move back by
// the wait, with nothing running meanwhile, as if that time had passed; 2 minutes of it in all.
export async function settle({ turns, drain, knex, chat }) {
  let moved = 0;
  for (let round = 0; round < 40; round += 1) {
    await drain(10000);
    await turns.requests.runDue();
    await drain(10000);
    const open = knex("bot_requests").where({ conversation_id: chat }).whereNotNull("next_step");
    const { pending, ms } = await open.clone().first(
      knex.raw("count(*)::int as pending"),
      knex.raw("ceil(greatest(0, extract(epoch from min(greatest(run_after, coalesce(lease_until, run_after))) - now()) * 1000))::int as ms")
    );
    if (!pending) return;
    if (moved + ms > 120_000) break;
    moved += ms;
    const back = knex.raw("make_interval(secs => ?)", [(ms + 1) / 1000]);
    await knex("bot_requests").where({ conversation_id: chat }).update({
      run_after: knex.raw("run_after - ?", [back]),
      lease_until: knex.raw("lease_until - ?", [back]),
      deadline_at: knex.raw("deadline_at - ?", [back])
    });
  }
  const stuck = await knex("bot_requests").where({ conversation_id: chat }).select("status", "next_step", "turns", "questions", "attempts", "last_error", "lease_until", "run_after");
  assert.fail(`requests didn't settle: ${JSON.stringify(stuck)}`);
}

/** What a bot last said in the asking chat. */
export const lastText = async ({ knex, chat }, bot) =>
  (await knex("messages").where({ conversation_id: chat, kind: "text", role: "bot", author_bot_id: bot.id }).orderBy("id", "desc").first())?.body.text;
/** The first request's card in the asking chat: one card for it, there and nowhere else. */
export const card = async ({ knex, chat }) => {
  const first = await knex("bot_requests").where({ conversation_id: chat }).orderBy("id").first();
  if (!first) return undefined;
  const cards = await knex("messages").where({ kind: "bot_request" }).whereRaw("body->>'requestId' = ?", [String(first.id)]);
  assert.deepEqual(cards.map((shown) => String(shown.conversation_id)), [String(chat)], "one card, in the asking chat");
  return cards[0].body;
};
export const requestOf = ({ knex, chat }, where = {}) => knex("bot_requests").where({ conversation_id: chat, ...where }).orderBy("id").first();
