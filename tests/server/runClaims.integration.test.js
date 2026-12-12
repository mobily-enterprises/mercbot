import assert from "node:assert/strict";
import test from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A bot's reply slot in a chat (D-48 runs, D-124): claiming one that's already running answers "busy" without an insert
// the database refuses. agent-runtime's claim inserts the run and reads a refused duplicate as busy, but json-rest-api
// logs every refused insert at error level ("Error in POST method") before the claim handles it, and a request's step
// or a goal round retries a busy bot every few seconds: Preview's log showed one every ~10 s while a bot worked. A run
// whose server stopped beating is still taken over, and a free slot is claimed as before.

/** Pat's bot Ada's reply slot in a chat of theirs, its runs (the records'), and how many inserts into agent_runs `work` makes. */
async function slot(context) {
  const kit = await startChatTurns(context, { reply: async () => ({ text: "Hi.", transcript: [] }) });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat], bots: [ada] });
  const { id: seat } = await kit.knex("chat_bots").where({ conversation_id: chat }).first();
  const runs = kit.records.agent.createRuns();
  const owner = { bot_id: ada, user_id: pat };
  const inserts = (work) => queriesDuring(kit.knex, work, { matching: /^insert into "agent_runs"/u });
  return { kit, seat, runs, owner, inserts };
}

test("a running reply's slot is busy, with no insert the database refuses", async (context) => {
  const { seat, runs, owner, inserts } = await slot(context);
  assert.equal(await runs.claim(seat, owner), true);
  let claimed;
  assert.equal(await inserts(async () => { claimed = await runs.claim(seat, owner); }), 0, "no insert the database refuses");
  assert.equal(claimed, false, "busy");
});

test("a running reply's slot whose server stopped beating is taken over", async (context) => {
  const { kit, seat, runs, owner } = await slot(context);
  assert.equal(await runs.claim(seat, owner), true);
  await kit.knex("agent_runs").where({ conversation_id: seat }).update({ heartbeat_at: kit.knex.raw("now() - interval '5 minutes'") });
  assert.equal(await runs.claim(seat, owner), true, "a run whose server stopped is taken over");
});

test("a released slot is claimed again, with one insert", async (context) => {
  const { seat, runs, owner, inserts } = await slot(context);
  assert.equal(await runs.claim(seat, owner), true);
  await runs.release(seat);
  let claimed;
  assert.equal(await inserts(async () => { claimed = await runs.claim(seat, owner); }), 1);
  assert.equal(claimed, true, "a free slot is claimed");
});
