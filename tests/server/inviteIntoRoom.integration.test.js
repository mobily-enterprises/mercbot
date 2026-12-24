import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { createRoomInvites } from "../../packages/bots/src/server/roomInvites.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { chatService } from "../support/chatService.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Inviting someone new from a room's "+" (J10, plan item 40, roomInvites.js): the home's one invitation (JSKIT's
// workspace_invites, made by its own route) brings its person into the room it was sent from as well. The room keeps
// which invitations will bring someone in, for its people; once the invited person has joined the home by it, the
// home's change of people (botsService.js homeChanged: chatMembers.js's, then joinInvitedRooms) adds them to the room by
// the room's own Invite, as the one who invited them: the room says so, and everyone in it, the newcomer too, hears of
// its members (the room calls them in).

// One connection pool for the file, closed after every test's own cleanup has run.
const knex = await connectTestDatabase();
after(() => knex.destroy());

/**
 * workspaces.core's `repositories.workspaceInvites`, the two reads roomInvites.js makes, over the test database in the
 * shape JSKIT answers them (its factory isn't exported): one invitation still pending in a home, and the home's pending
 * ones, each with its `expiresAt`. Neither leaves out one past its time, so the rooms' own check that an invitation is
 * open is what the tests prove, whatever a JSKIT release's list leaves out.
 */
const inviteReads = { one: 0, all: 0 };
const workspaceInvites = Object.freeze({
  async findPendingByIdForWorkspace(inviteId, workspaceId) {
    inviteReads.one += 1;
    if (!/^\d+$/u.test(String(inviteId))) return null;
    const row = await knex("workspace_invites").where({ id: inviteId, workspace_id: workspaceId, status: "pending" })
      .first("id", "workspace_id", "expires_at", "invited_by_user_id");
    return row
      ? { id: String(row.id), workspaceId: String(row.workspace_id), status: "pending", invitedByUserId: String(row.invited_by_user_id), expiresAt: row.expires_at?.toISOString() ?? null }
      : null;
  },
  async listPendingByWorkspaceIdWithWorkspace(workspaceId) {
    inviteReads.all += 1;
    const rows = await knex("workspace_invites").where({ workspace_id: workspaceId, status: "pending" }).select("id", "expires_at");
    return rows.map((row) => ({ id: String(row.id), expiresAt: row.expires_at?.toISOString() ?? null }));
  }
});

/**
 * Sara (owner) and Ben (member) in a home of their own, Dana not in it yet, and Sara's room "Launch party" with Ben in
 * it; with the chat routes' service over the test's records.
 */
async function party(context) {
  const parts = await startChatRecords(knex, context);
  const [sara, ben, dana, eve] = await newPeople({ knex, cleanup: context }, ["Sara", "Ben", "Dana", "Eve"]);
  const { homeId } = await newHome({ knex, cleanup: context }, sara, { members: [ben, eve], name: "Bakery", slug: "invite-room" });
  const service = chatService(parts);
  const invites = createRoomInvites({ records: parts.records, chats: service.chats, systemContext: parts.systemContext, workspaceInvites });
  // The home's change of people as the bots service runs it.
  const homeChanged = async (homeId) => {
    await service.chats.homeChanged(homeId);
    await invites.joinInvitedRooms(homeId);
  };
  const asSara = memberOptions({ userId: sara, homeId, role: "owner" });
  const asBen = memberOptions({ userId: ben, homeId });
  const asEve = memberOptions({ userId: eve, homeId });
  const { chat: room } = await service.chats.create({ kind: "private", title: "Launch party", people: [ben] }, asSara);
  return { ...parts, ...service, invites, homeChanged, homeId, sara, ben, dana, eve, asSara, asBen, asEve, room };
}

/** The home's invitation of `email`, sent by `by`, as JSKIT's route writes it: its id. */
async function invitation(homeId, email, by) {
  const [row] = await knex("workspace_invites").insert({
    workspace_id: homeId,
    email,
    role_sid: "member",
    status: "pending",
    token_hash: randomBytes(16).toString("hex"),
    invited_by_user_id: by,
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  }).returning("id");
  return String(row.id);
}

/** `userId` accepts the invitation and joins its home, as JSKIT's acceptance writes it. */
async function accepts(homeId, inviteId, userId) {
  await knex("workspace_invites").where({ id: inviteId }).update({ status: "accepted", accepted_at: new Date() });
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: userId, role_sid: "member", status: "active", accepted_invite_id: inviteId });
}

const peopleIn = async (records, chatId, options) => (await records.chats.people(chatId, options)).map((person) => String(person.user_id)).sort();

test("an invitation sent from a room brings its person into the home and that room, added by who invited them", async (context) => {
  const { invites, homeChanged, records, heard, homeId, sara, ben, dana, asSara, asBen, room } = await party(context);
  const inviteId = await invitation(homeId, "dana@example.com", sara);

  assert.deepEqual(await invites.inviteToRoom(room.id, { inviteId }, asSara), { inviteIds: [inviteId] });
  assert.deepEqual(await invites.roomInvites(room.id, asBen), { inviteIds: [inviteId] }, "the room's people see who is invited into it");
  assert.deepEqual(await invites.inviteToRoom(room.id, { inviteId }, asSara), { inviteIds: [inviteId] }, "kept once however often it's sent");

  // Until Dana joins, the home's change of people leaves the room as it is.
  await homeChanged(homeId);
  assert.deepEqual(await peopleIn(records, room.id, asSara), [sara, ben].sort());

  await accepts(homeId, inviteId, dana);
  heard.length = 0;
  await homeChanged(homeId);
  assert.deepEqual(await peopleIn(records, room.id, asSara), [sara, ben, dana].sort(), "Dana is in the room");
  const line = await knex("messages").where({ conversation_id: room.id, kind: "event" }).orderBy("id", "desc").first("body", "author_user_id");
  assert.deepEqual([line.body.text, String(line.author_user_id)], ["Sara added Dana.", sara], "the room says who brought her in");
  const roomNews = heard.filter((news) => news.chatId === String(room.id));
  assert.deepEqual(roomNews, [
    { keys: [sara, ben, dana].sort((a, b) => a - b), type: "chat", chatId: String(room.id), change: "members", homeId },
    { keys: [sara, ben, dana].sort((a, b) => a - b), type: "messages", chatId: String(room.id) }
  ], "everyone in the room hears of her, Dana too: the room calls her in");
  assert.deepEqual(await invites.roomInvites(room.id, asSara), { inviteIds: [] }, "nobody is waiting to join any more");
  assert.equal((await knex("chat_invites").where({ invite_id: inviteId })).length, 0);

  // Another change of the home's people adds no one twice.
  await homeChanged(homeId);
  assert.equal((await knex("messages").where({ conversation_id: room.id }).whereRaw("body->>'text' = ?", ["Sara added Dana."])).length, 1);
});

test("only a room's own people bring someone invited into it, and never into a direct chat or the everyone chat", async (context) => {
  const { chats, invites, records, homeId, sara, eve, asSara, asEve, room } = await party(context);
  const inviteId = await invitation(homeId, "dana@example.com", sara);

  await assert.rejects(invites.inviteToRoom(room.id, { inviteId }, asEve), { statusCode: 404 }, "Eve can't open Sara's private room");
  await assert.rejects(invites.roomInvites(room.id, asEve), { statusCode: 404 });
  const { chat: open } = await chats.create({ title: "Open room" }, asSara);
  await assert.rejects(invites.inviteToRoom(open.id, { inviteId }, asEve), { statusCode: 403, code: "bots_chat_join_first" });
  await assert.rejects(invites.inviteToRoom(room.id, { inviteId: "nope" }, asSara), { statusCode: 400, code: "bots_chat_invite_missing" });
  const { chat: quiet } = await chats.personDirect(eve, asSara);
  await assert.rejects(invites.inviteToRoom(quiet.id, { inviteId }, asSara), { statusCode: 409 });
  const everyone = await records.chats.makeEveryoneChat({ title: "Bakery" }, asSara);
  await assert.rejects(invites.inviteToRoom(everyone.id, { inviteId }, asSara), { statusCode: 409, code: "bots_chat_everyone" });
  assert.equal((await knex("chat_invites").where({ invite_id: inviteId })).length, 0, "nothing kept for any refusal");
});

test("someone in the room can't bring in another person's invitation: the same refusal as one that isn't there, nothing kept", async (context) => {
  const { invites, homeId, sara, asSara, asBen, room } = await party(context);
  // Sara (the owner) sent it; Ben is in the room and tries ids in turn.
  const inviteId = await invitation(homeId, "dana@example.com", sara);
  await assert.rejects(invites.inviteToRoom(room.id, { inviteId }, asBen), {
    statusCode: 404, code: "bots_chat_invite_not_found", message: "That invitation isn't there: send it again."
  });
  assert.equal((await knex("chat_invites").where({ invite_id: inviteId })).length, 0, "nothing kept");
  assert.deepEqual(await invites.inviteToRoom(room.id, { inviteId }, asSara), { inviteIds: [inviteId] }, "Sara's own goes in");
});

test("an inviter who left the room before the person joined only brings them into the home", async (context) => {
  const { chats, invites, homeChanged, records, homeId, sara, ben, dana, asSara, asBen, room } = await party(context);
  const inviteId = await invitation(homeId, "dana@example.com", ben);
  await invites.inviteToRoom(room.id, { inviteId }, asBen);
  await chats.leave(room.id, asBen);

  await accepts(homeId, inviteId, dana);
  await homeChanged(homeId);
  assert.deepEqual(await peopleIn(records, room.id, asSara), [sara], "Dana joined the home, not the room Ben left");
  assert.equal((await knex("chat_invites").where({ invite_id: inviteId })).length, 0, "and the room forgot the invitation");
});

test("an invitation that isn't there, or a room of another home, is refused in words and nothing is kept", async (context) => {
  const { invites, homeId, sara, asSara, room } = await party(context);
  const [zoe] = await newPeople({ knex, cleanup: context }, ["Zoe"]);
  const { homeId: otherHome } = await newHome({ knex, cleanup: context }, zoe, { name: "Florist", slug: "invite-other" });
  const asZoe = memberOptions({ userId: zoe, homeId: otherHome, role: "owner" });
  const inviteId = await invitation(homeId, "dana@example.com", sara);

  await assert.rejects(invites.inviteToRoom(room.id, { inviteId }, asZoe), { statusCode: 404 }, "another home's room is not found");
  await assert.rejects(invites.roomInvites(room.id, asZoe), { statusCode: 404 });
  const missing = String(Number(inviteId) + 1000000);
  await assert.rejects(invites.inviteToRoom(room.id, { inviteId: missing }, asSara), { statusCode: 404, code: "bots_chat_invite_not_found" });
  await assert.rejects(invites.inviteToRoom(room.id, {}, asSara), { statusCode: 400, code: "bots_chat_invite_missing" });
  assert.equal((await knex("chat_invites").where({ conversation_id: room.id })).length, 0, "nothing kept for any refusal");
});

test("only this home's invitation still pending brings someone into a room: another home's, a withdrawn or an expired one is refused", async (context) => {
  const { invites, homeId, sara, asSara, room } = await party(context);
  const [zoe] = await newPeople({ knex, cleanup: context }, ["Zoe"]);
  const { homeId: otherHome } = await newHome({ knex, cleanup: context }, zoe, { name: "Florist", slug: "invite-theirs" });
  const theirs = await invitation(otherHome, "dana@example.com", zoe);
  const withdrawn = await invitation(homeId, "kim@example.com", sara);
  await knex("workspace_invites").where({ id: withdrawn }).update({ status: "revoked", revoked_at: new Date() });
  const expired = await invitation(homeId, "lee@example.com", sara);
  await knex("workspace_invites").where({ id: expired }).update({ expires_at: new Date(Date.now() - 60 * 1000) });

  for (const inviteId of [theirs, withdrawn, expired]) {
    await assert.rejects(invites.inviteToRoom(room.id, { inviteId }, asSara), {
      statusCode: 404, code: "bots_chat_invite_not_found", message: "That invitation isn't there: send it again."
    });
  }
  assert.equal((await knex("chat_invites").where({ conversation_id: room.id })).length, 0, "nothing kept for any refusal");
});

test("a withdrawn or expired invitation's room is forgotten, by the room's people's read and by the home's change of people", async (context) => {
  const { invites, homeChanged, homeId, sara, asSara, asBen, room } = await party(context);
  const kim = await invitation(homeId, "kim@example.com", sara);
  const lee = await invitation(homeId, "lee@example.com", sara);
  const max = await invitation(homeId, "max@example.com", sara);
  for (const inviteId of [kim, lee, max]) await invites.inviteToRoom(room.id, { inviteId }, asSara);

  // Kim's invitation is withdrawn and Lee's runs out: the room's people see only Max waiting, and the rows go.
  await knex("workspace_invites").where({ id: kim }).update({ status: "revoked", revoked_at: new Date() });
  await knex("workspace_invites").where({ id: lee }).update({ expires_at: new Date(Date.now() - 60 * 1000) });
  Object.assign(inviteReads, { one: 0, all: 0 });
  assert.deepEqual(await invites.roomInvites(room.id, asBen), { inviteIds: [max] });
  assert.deepEqual(inviteReads, { one: 0, all: 1 }, "one read of the home's pending invitations, however many rows");
  assert.deepEqual((await knex("chat_invites").where({ conversation_id: room.id }).orderBy("id")).map((row) => String(row.invite_id)), [max]);

  // Max's is withdrawn too: the home's next change of people forgets it, with nobody added.
  await knex("workspace_invites").where({ id: max }).update({ status: "revoked", revoked_at: new Date() });
  await homeChanged(homeId);
  assert.equal((await knex("chat_invites").where({ conversation_id: room.id })).length, 0);
});
