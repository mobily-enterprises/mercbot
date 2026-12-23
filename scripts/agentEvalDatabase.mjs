// readable-check: allow no-direct-knex - infrastructure: a developer's evaluation run makes its own person and homes on its own disposable database
// readable-check: allow no-hand-scope - infrastructure: a developer's evaluation run reads the chats of a disposable home it made, on its own disposable database, with no table resource
// The database our side of the agent cases runs on (D-48, scripts/agent-evals-ours.mjs): `<TEST_DB_NAME>_eval`, restored
// afresh from JSKIT's snapshot of the migrations and the test users as the test suites' copies are (prepareTestDatabases(),
// knexfile.js's testDatabaseSchema), and apart from theirs, since an evaluation runs for many minutes, as
// `npm run check:templates` has its `<TEST_DB_NAME>_tc`; and a person and homes of the run's own in it, never rows it
// didn't make.
import { randomUUID } from "node:crypto";
import knexLib from "knex";

/**
 * The evaluations' database: the test database's name with `_eval`.
 * @param {Record<string, string | undefined>} env
 */
export function evalDatabaseName(env) {
  const name = String(env.TEST_DB_NAME || "").trim();
  if (!name) throw new Error("The evaluations run on a copy of the test database of their own: set TEST_DB_NAME.");
  return `${name}_eval`;
}

/**
 * The evaluations' database, made afresh from the snapshot, and a Knex on it; this process's DB_NAME and TEST_DB_NAME
 * then name it, so whatever reads them here reaches it and nothing else.
 */
export async function openEvalDatabase() {
  const name = evalDatabaseName(process.env);
  const { prepareTestDatabases } = await import("@jskit-ai/database-runtime/server/testDatabases");
  const { default: knexConfig, testDatabaseSchema } = await import("../knexfile.js");
  const { databases: [database] } = await prepareTestDatabases({ knexConfig, environment: { ...process.env, TEST_DB_NAME: name }, schema: testDatabaseSchema });
  Object.assign(process.env, { DB_NAME: database, TEST_DB_NAME: database });
  return knexLib({ ...knexConfig, connection: { ...knexConfig.connection, database } });
}

/**
 * A home of the evaluations' own, `slug`, owned by `userId`, with its settings: as a person's new home starts.
 * @param {import("knex").Knex} knex
 * @param {{ userId: string, slug: string, name: string }} home
 * @returns {Promise<string>} its id
 */
export async function makeEvalHome(knex, { userId, slug, name }) {
  const [home] = await knex("workspaces").insert({ slug, name, owner_user_id: userId, is_personal: false }).returning("id");
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: userId, role_sid: "owner", status: "active" });
  await knex("workspace_settings").insert({ workspace_id: home.id });
  return String(home.id);
}

/**
 * The run's own person, and their home, where the folder cases' bots are made.
 * @param {import("knex").Knex} knex
 * @returns {Promise<{ userId: string, homeId: string }>}
 */
export async function makeEvalPerson(knex) {
  const stamp = randomUUID().slice(0, 8);
  const [person] = await knex("users").insert({
    auth_provider: "test",
    auth_provider_user_sid: `eval-${stamp}`,
    email: `eval-${stamp}@example.test`,
    username: `eval${stamp}`,
    display_name: "Eval"
  }).returning("id");
  const userId = String(person.id);
  return { userId, homeId: await makeEvalHome(knex, { userId, slug: `eval-${stamp}`, name: "Eval" }) };
}

/** The bots' seats in every chat of a home (chat_bots ids, D-112), by which its bots' runs and goals are keyed. */
export const homeSeats = (knex, homeId) => knex("chat_bots").select("chat_bots.id")
  .join("conversations", "conversations.id", "chat_bots.conversation_id")
  .where("conversations.workspace_id", homeId);

/**
 * Whether a case's home is still at work: a bot's goal in any of its chats has a round due, or a bot's run in one is
 * under way. A Builder may carry an app on in the person's Making apps chat, not the chat it was asked in.
 * @param {import("knex").Knex} knex
 * @param {string} homeId
 */
export async function homeAtWork(knex, homeId) {
  const due = await knex("agent_goals").whereIn("conversation_id", homeSeats(knex, homeId)).where({ status: "active" }).whereNotNull("round_at").first("id");
  return Boolean(due || await knex("agent_runs").whereIn("conversation_id", homeSeats(knex, homeId)).first("conversation_id"));
}

/**
 * Every chat of a home with its messages, in order, as a case's run keeps them before its home is removed.
 * @param {import("knex").Knex} knex
 * @param {string} homeId
 * @returns {Promise<Array<{ chat: object, messages: object[] }>>}
 */
export async function homeChats(knex, homeId) {
  const chats = await knex("conversations").where({ workspace_id: homeId }).orderBy("id");
  const messages = await knex("messages").whereIn("conversation_id", chats.map((chat) => chat.id)).orderBy("id");
  return chats.map((chat) => ({ chat, messages: messages.filter((message) => String(message.conversation_id) === String(chat.id)) }));
}
