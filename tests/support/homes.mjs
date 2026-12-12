// The people and homes a server test makes on its database copy (D-36: bots, chats and accounts belong to a home). A
// test makes the people and homes it asserts, with the names, roles and addresses its assertions read, and they go
// when it ends: `kit` is `{ knex, cleanup }`, where `cleanup` is the test's context or its cleanupStack (left out, the
// test removes them itself). The snapshot's three test users (testUsers.mjs) are read, never made, by testHome,
// separateHome and the files whose homes are theirs.
import { randomBytes } from "node:crypto";
import { seedChat } from "./chatFixtures.mjs";

/** A stamp no other test's rows share: it makes each person's sign-in, address and username, and each home's slug. */
export const newStamp = () => `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;

/**
 * People of the test's own, in the order given: each a name (their display name), or `{ name, email }` for a person
 * whose address the test reads. Their sign-in is `<name>-<stamp>`, their address `<name>-<stamp>@example.com` and their
 * username `<name><stamp>`, the name in lower case without spaces. They go when the test ends, with the homes they own.
 * @param {{ knex: import("knex").Knex, cleanup?: { after: (work: () => unknown) => void } }} kit
 * @param {Array<string | { name: string, email?: string }>} people
 * @param {{ stamp?: string }} [options]
 * @returns {Promise<string[]>} their ids
 */
export async function newPeople({ knex, cleanup }, people, { stamp = newStamp() } = {}) {
  const rows = people.map((person) => (typeof person === "string" ? { name: person } : person));
  const keys = rows.map(({ name }) => name.toLowerCase().replace(/\s+/gu, ""));
  if (new Set(keys).size !== keys.length) throw new Error(`newPeople makes people of different names: ${keys.join(", ")}.`);
  const ids = (await knex("users").insert(rows.map(({ name, email }, at) => ({
    auth_provider: "test",
    auth_provider_user_sid: `${name}-${stamp}`,
    email: email ?? `${keys[at]}-${stamp}@example.com`,
    username: `${keys[at]}${stamp}`,
    display_name: name
  }))).returning("id")).map((row) => String(row.id));
  cleanup?.after(async () => {
    await knex("workspaces").whereIn("owner_user_id", ids).del();
    await knex("users").whereIn("id", ids).del();
  });
  return ids;
}

/**
 * A home of the test's own, which `owner` owns and is the owner member of, with `members` beside them: each an id (a
 * member, active) or `[id, role, status]`. With `settings`, its settings row as a new home's (workspace_settings).
 * `ownerMember: false` leaves the owner out of its members, for the apps tests' homes, whose own tests add the
 * memberships they read. It goes when the test ends, with its memberships, bots and chats.
 * @param {{ knex: import("knex").Knex, cleanup?: { after: (work: () => unknown) => void } }} kit
 * @param {string | number} owner
 * @param {{ members?: Array<string | number | [string | number, string, string?]>, name?: string, slug?: string,
 *   personal?: boolean, settings?: boolean, ownerMember?: boolean, stamp?: string }} [options] `slug` starts the home's
 *   slug, the stamp ends it
 * @returns {Promise<{ homeId: string, slug: string }>}
 */
export async function newHome({ knex, cleanup }, owner, {
  members = [], name = "Test home", slug = "home", personal = false, settings = false, ownerMember = true, stamp = newStamp()
} = {}) {
  const homeSlug = `${slug}-${stamp}`;
  const [row] = await knex("workspaces").insert({ slug: homeSlug, name, owner_user_id: owner, is_personal: personal }).returning("id");
  const homeId = String(row.id);
  cleanup?.after(() => knex("workspaces").where({ id: homeId }).del());
  const memberships = [...(ownerMember ? [[owner, "owner"]] : []), ...members].map((member) => {
    const [userId, role = "member", status = "active"] = Array.isArray(member) ? member : [member];
    return { workspace_id: homeId, user_id: userId, role_sid: role, status };
  });
  if (memberships.length) await knex("workspace_memberships").insert(memberships);
  if (settings) await knex("workspace_settings").insert({ workspace_id: homeId });
  return { homeId, slug: homeSlug };
}

/**
 * People of a test's own and a home of its own they are members of, the first its owner and the rest members unless
 * one says its role (`{ name, role, status, email }`), with the home's settings; removed with it.
 * @param {{ knex: import("knex").Knex, cleanup?: { after: (work: () => unknown) => void } }} kit
 * @param {Array<string | { name: string, email?: string, role?: string, status?: string }>} people
 * @param {{ name?: string, slug?: string }} [options] the home's name and the start of its slug
 * @returns {Promise<{ homeId: string, people: string[] }>}
 */
export async function homeOfPeople(kit, people, { name = "Turns test", slug = "turns" } = {}) {
  const stamp = newStamp();
  const ids = await newPeople(kit, people, { stamp });
  const roles = people.map((person) => (typeof person === "string" ? {} : person));
  const members = ids.slice(1).map((id, at) => [id, roles[at + 1].role ?? "member", roles[at + 1].status ?? "active"]);
  const { homeId } = await newHome(kit, ids[0], { members, name, slug, settings: true, stamp });
  return { homeId, people: ids };
}

/**
 * Bots of a home, made by `madeBy`, in the order named; their ids.
 * @param {{ knex: import("knex").Knex }} kit
 */
export async function botsOf({ knex }, homeId, madeBy, names) {
  const rows = await knex("bots").insert(names.map((name) => ({ made_by: madeBy, workspace_id: homeId, name, color: "#1E86FC" }))).returning("id");
  return rows.map((row) => String(row.id));
}

/**
 * The test person's home (D-36): bots belong to a home, so tests create theirs in it. The test database's user gets
 * one the first time it's needed, and keeps it.
 */
export async function testHome(knex, userId) {
  const existing = await knex("workspace_memberships").where({ user_id: userId, status: "active" }).orderBy("workspace_id").first();
  if (existing) return existing.workspace_id;
  const [home] = await knex("workspaces").insert({ slug: `test-home-${userId}`, name: "Test home", owner_user_id: userId, is_personal: true }).returning("id");
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: userId, role_sid: "owner", status: "active" });
  await knex("workspace_settings").insert({ workspace_id: home.id });
  return home.id;
}

/**
 * A bot in the test home, made by the test person, with their direct chat with it: Private, theirs alone (D-112).
 * `conversation_id` is the chat, `chat_bot_id` the bot's seat in it.
 */
export async function testBot(knex, userId, fields = {}) {
  return botIn(knex, await testHome(knex, userId), userId, fields);
}

/**
 * A home of the test's own (not anyone's first home), which `ownerId` owns and each of `members` belongs to as a
 * member, so the accounts a test connects there are its alone (D-111: every account of a home is everyone's in it).
 * Deleting the home removes its memberships and accounts with it. Its id.
 */
export async function separateHome(knex, ownerId, members = []) {
  return (await newHome({ knex }, ownerId, { members, name: "Accounts test", slug: "accounts", settings: true })).homeId;
}

/**
 * A bot `userId` made in `workspaceId`, with their direct chat with it, as testBot makes one in their first home:
 * `conversation_id` is the chat, `chat_bot_id` the bot's seat in it (D-112).
 */
export async function botIn(knex, workspaceId, userId, fields = {}) {
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: workspaceId, name: "Disposable", color: "#1E86FC", ...fields }).returning("*");
  const chat = await seedChat(knex, { homeId: workspaceId, direct: { userId, botId: bot.id } });
  return { ...bot, conversation_id: chat.id, chat_bot_id: chat.chatBotIds.get(String(bot.id)) };
}
