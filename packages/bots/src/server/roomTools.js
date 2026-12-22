import { lstat } from "node:fs/promises";
import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { listInWords } from "@local/account/list-in-words";
import { TONE_PERMISSION } from "@local/homes/tones";
import { mayChangeBot } from "./botAdditions.js";
import { folderOf } from "./fileTools.js";
import { escape, mentionMarkers, withMentions } from "./mentions.js";
import { isDirect } from "./records/chatRepository.js";
import { BOT_WINDOW } from "./records/seatWindows.js";

// Rooms a bot starts (D-122): start_room proposes one, with its name, Private or Public, the home's bots and people in
// it and a first message (a brief), always on a card for the person the bot works for. Only their yes makes it, as
// them, through the same create as New room's (chatMembers.js), so the brief, which may carry this chat's words,
// leaves the chat only once they've seen it on the card. The brief is for one bot of the room, which answers it there
// by itself once the room is made: the Builder when it's among them (a database or an app), else the first other bot
// the card names. The brief @-mentions it, and the bot that wrote it doesn't answer its own brief.
// invite_bot (O22) brings one of the home's bots into the bot's own chat, on a card for the same person: their yes adds it
// as them, through Invite's own add (chatInvites.js), so whether they may add bots there decides.

/** The most a brief may be: a message's length (botRows.js messageBody). */
const BRIEF_LIMIT = 8000;
// The most bots and people a card names besides the bot and the person.
const NAMED_LIMIT = 20;

export const sameName = (name) => String(name ?? "").trim().toLowerCase();
/** Who a card names besides the person it's for, the proposing bot always among them: "you, Whiskers and Mercbot". */
const withWhom = (people, bots) => listInWords(["you", ...people.slice(1).map((person) => person.name), ...bots.map((bot) => bot.name)]);
// What a refusal of a member says, when its own words name no one.
const GONE = Object.freeze({
  bots_person_not_found: "Someone on the card isn't in this home any more.",
  bots_bot_not_found: "A bot on the card isn't in this home any more."
});

/**
 * The bot a brief is for: the home's Builder when the card names it, else the first bot it names other than the
 * proposer; null for a room with no other bot.
 * @param {Array<{ id: string, name: string }>} bots the card's bots, the proposer first
 * @param {string | null} builderId
 */
export function briefFor(bots, builderId) {
  const others = bots.slice(1);
  return others.find((bot) => bot.id === String(builderId)) || others[0] || null;
}

/** The brief, @-mentioning the bot it's for: "Mercbot, …" becomes "@Mercbot, …", and one that never names it starts so. */
function addressed(brief, to) {
  if (!to || new RegExp(`@${escape(to.name)}(?![\\p{L}\\p{N}_])`, "u").test(brief)) return brief;
  if (new RegExp(`^${escape(to.name)}(?![\\p{L}\\p{N}_])`, "u").test(brief)) return `@${brief}`;
  return `@${to.name} ${brief}`;
}

/**
 * The bots and people a card names, from what the model gave: the home's bots by name (none archived) and its active
 * members by name, in any case, the proposing bot and the person always among them; each read finds those named alone
 * (directory.botNamed, chats.membersCalled), whatever the home's size. An error the model sees for a name that isn't
 * one of them.
 * @param {object} shared
 * @param {import("./types.js").BotRecords} shared.records
 * @param {object} shared.seat the proposing bot in its chat, for its person
 * @param {object} shared.call the model's reader
 * @param {{ bots: string[], people: string[] }} named
 */
async function membersNamed({ records, seat, call }, named) {
  const bots = [{ id: String(seat.id), name: seat.name }];
  for (const name of named.bots) {
    const found = await records.directory.botNamed(name, call);
    if (!found) return { error: `There's no bot called "${name}" in this home. The home's bots are in the Current state note.` };
    if (found.archivedAt) return { error: `${found.name} is archived, so it can't be in a new room.` };
    if (!bots.some((bot) => bot.id === found.id)) bots.push({ id: found.id, name: found.name });
  }
  const [names, members] = await Promise.all([
    records.chats.names([String(seat.user_id)], call),
    named.people.length ? records.chats.membersCalled(named.people, call) : []
  ]);
  const people = [{ id: String(seat.user_id), name: names.get(String(seat.user_id)) || "You" }];
  for (const name of named.people) {
    const matches = members.filter((member) => sameName(member.name) === sameName(name));
    if (!matches.length) return { error: `Nobody called "${name}" is in this home: a room has only the home's people.` };
    if (matches.length > 1) return { error: `More than one person in this home is called "${name}". Ask the person which one they mean.` };
    if (!people.some((person) => person.id === matches[0].id)) people.push(matches[0]);
  }
  return { bots, people };
}

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const START_ROOM_INPUT = z.object({
  title: z.string().min(1).max(80).describe("The room's name, short: \"Cats database\""),
  kind: z.enum(["private", "public"]).default("private").describe("private: only its people can open it (the default); public: everyone in the home can"),
  bots: z.array(z.string().min(1).max(80)).max(NAMED_LIMIT).default([]).describe("The other bots of this home in it, by name (the Builder for a database or an app)"),
  people: z.array(z.string().min(1).max(120)).max(NAMED_LIMIT).default([]).describe("Other people of this home in it, by name; leave out for just the person"),
  brief: z.string().min(1).max(BRIEF_LIMIT).describe("The room's first message, from you: what the person wants, written from this conversation, for the others to work from")
});
const INVITE_BOT_INPUT = z.object({
  bot: z.string().min(1).max(80).describe("The home's bot to bring into this chat, by name")
});
// What a bot brought in will read of the chat, as the card says it (seatWindows.js startsFor).
const READS = Object.freeze({
  "hand-off": "It will read the chat from when it first worked on it here.",
  window: `It will read the last ${BOT_WINDOW} messages.`,
  whole: "It will read the whole chat."
});
// Where invite_bot is refused before any bot is named: no other bot joins these chats.
const NO_ROOM_FOR = "Offer start_room for a room with that bot instead.";

// Changing a room, its members and its files when the person asks (manage's room, member and file actions,
// assistantTools.js): what can be put back is done at once, as the person, through the same functions Classic's routes
// call (chatMembers.js, the files store), so who may is decided as it is there, and the change is said in a line with
// Undo, which the page runs through Classic's own routes (`body.undo`, MercbotUndoChip.vue). Archiving, deleting, taking
// a person out and deleting a file are never done by the tool: each is a card the person presses (ROOM_ACTIONS below).

// The person's own place in a room: what each action sets, and what its line says.
const PERSONAL = Object.freeze({
  mute: { field: "muted", value: true, done: "Muted" },
  unmute: { field: "muted", value: false, done: "Unmuted" },
  pin: { field: "pinned", value: true, done: "Pinned" },
  unpin: { field: "pinned", value: false, done: "Unpinned" },
  put_away: { field: "hidden", value: true, done: "Put away" },
  bring_back: { field: "hidden", value: false, done: "Brought back" },
  mark_read: { field: "unread", value: false, done: "Marked read" },
  mark_unread: { field: "unread", value: true, done: "Marked unread" }
});
/** manage's actions on a room (the person's own place in it, then everyone's), its members and the bot's files. */
export const ROOM_CHANGES = Object.freeze({
  room: Object.freeze([...Object.keys(PERSONAL), "rename_room", "join_in_on", "join_in_off", "archive_room", "delete_room"]),
  members: Object.freeze(["take_bot_out", "make_leader", "take_person_out"]),
  files: Object.freeze(["make_folder", "rename_file", "delete_file"])
});
// What a refusal says the person may not do, by the card's action.
const VERBS = Object.freeze({ archive_room: "archive", delete_room: "delete" });
// The roles that manage a home (config/roles.js: the owner's "*" and the admin's workspace.settings.update), whose
// permission Classic's checks read (managesHome).
const MANAGERS = Object.freeze(["owner", "admin"]);
const MANAGES = "workspace.settings.update";

/** A room as a line names it: "Launch party", or "this chat" for the turn's own. */
const roomWords = (chat, here) => (here ? "this chat" : `“${chat.title || "the chat"}”`);
/** A refusal the service words (who may, a direct chat, the everyone chat), as the tool's answer; anything else throws. */
export function refused(error) {
  if (!(error?.statusCode < 500)) throw error;
  return { error: error.message };
}

/**
 * The person a turn works for, as their own call to Classic's routes would be: their home and their reach (a job acting
 * for them, which opens the chats they can open, never only the turn's chat as the model's reader does), with their role's
 * say over the home (an owner's or admin's, which Classic's checks read from the request, and an owner's over its tone).
 * Made once, when first needed.
 * @param {{ systemContext: (reason: string) => object, records: import("./types.js").BotRecords, homeId: string, userId: string }} who
 * @returns {() => Promise<{ context: object }>}
 */
export function personsCall({ systemContext, records, homeId, userId }) {
  let made = null;
  async function make() {
    const context = systemContext("a bot changes a room or its files as the person who asked")
      .forWorkspaceUser(String(homeId), String(userId), { actorId: String(userId) });
    const role = await records.chats.roleIn(String(userId), { context });
    // An owner's "*" grants the say over the home's tone too (config/roles.js), which their role alone holds.
    const permissions = [...(MANAGERS.includes(role) ? [MANAGES] : []), ...(role === "owner" ? [TONE_PERMISSION] : [])];
    return { context: { ...context, permissions } };
  }
  return () => (made ??= make());
}

/**
 * start_room, in the person's own turn: a card for them proposing a room.
 * @param {object} shared
 * @param {import("./types.js").BotRecords} shared.records
 * @param {object} shared.seat the bot in its chat, for the person it works for
 * @param {object} shared.call the model's reader
 * @param {(actionId: string, input: object) => Promise<object>} shared.attempt the turn's way to an action (botTools.js),
 *   which parks start_room on its card
 * @param {string | null} [shared.builderId] the home's Builder, whom a brief is for when the card names it
 */
export function buildRoomTools({ records, seat, call, attempt, builderId = null }) {
  async function startRoom({ title, kind = "private", bots = [], people = [], brief }) {
    const name = String(title).trim();
    const words = String(brief).trim();
    if (!name) return { error: "Give the room a name." };
    if (!words) return { error: "Write the brief: what the room is for, from this conversation." };
    const members = await membersNamed({ records, seat, call }, { bots, people });
    if (members.error) return members;
    const to = briefFor(members.bots, builderId);
    return attempt("start_room", {
      title: name,
      kind,
      bots: members.bots,
      people: members.people,
      brief: addressed(words, to),
      ...(to ? { to: to.id } : {})
    });
  }
  /**
   * invite_bot: a card for the person proposing one of the home's bots joins this chat. Refused, in its answer, in the
   * everyone chat, a one-to-one chat, for the bot itself, an archived bot and one already here. The card says what the
   * bot will read, as adding it works it out (seatWindows.js startsFor): from its first hand-off's card when that's
   * earlier than its window, its last messages, or the whole of a short chat.
   */
  async function inviteBot({ bot }) {
    if (seat.chat.everyone) return { error: `This is the home's everyone chat: no bot is brought into it. ${NO_ROOM_FOR}` };
    if (isDirect(seat.chat)) return { error: `This is a one-to-one chat: no other bot is brought into it. ${NO_ROOM_FOR}` };
    const found = await records.directory.botNamed(bot, call);
    if (!found) return { error: `There's no bot called "${bot}" in this home. The home's bots are in the Current state note.` };
    if (String(found.id) === String(seat.id)) return { error: "That's you: you're already in this chat." };
    if (found.archivedAt) return { error: `${found.name} is archived, so it can't be brought into this chat.` };
    const [here, starts] = await Promise.all([
      records.chats.bots(String(seat.chat_id), call),
      records.chats.startsFor(String(seat.chat_id), [String(found.id)], call)
    ]);
    if (here.some((entry) => String(entry.bot_id) === String(found.id))) {
      return { error: `${found.name} is already in this chat: mention it (@${found.name}) and it answers here.` };
    }
    // What it would read once added, as the add itself works it out: from its first hand-off, its window, or the whole chat.
    const { readsFrom, firstHandOff } = starts.get(String(found.id));
    const reads = firstHandOff ? "hand-off" : readsFrom == null ? "whole" : "window";
    return attempt("invite_bot", { bot: { id: String(found.id), name: found.name }, reads });
  }
  return {
    startRoom: createTool(Object.freeze({
      id: "start_room",
      description:
        "Start a new room with the person, you and others of this home, for a job that needs them: above all to bring in the home's Builder when they want a database, a table or an app. " +
        "It shows the person a card with the room's name, Private or Public, who is in it and your brief, and nothing happens unless they say yes; then the room is made with exactly them, and your brief is its first message. " +
        "You and the person are always in it.",
      inputSchema: START_ROOM_INPUT,
      execute: (input) => startRoom(input)
    })),
    // Only a bot seated in its chat brings another in; a bot working a request from it isn't there (chatSeats.js seatIn).
    ...(seat.chat_bot_id ? {
      inviteBot: createTool(Object.freeze({
        id: "invite_bot",
        description:
          "Bring another bot of this home into this chat, so it reads the chat and answers here itself. " +
          "It shows the person a card, and nothing happens unless they say yes; then the bot is added as them. " +
          "Not for this home's everyone chat or a one-to-one chat: offer start_room for a room with that bot instead. " +
          "An app's chat, a person's own chat with you inside an app, isn't one: another bot can be brought into it.",
        inputSchema: INVITE_BOT_INPUT,
        execute: (input) => inviteBot(input)
      }))
    } : {})
  };
}

/**
 * manage's room, member and file actions (assistantTools.js), in the person's own turn: each through Classic's own
 * functions, as the person, answering the model in words.
 * @param {object} shared
 * @param {object} shared.seat the bot in its chat, for the person it works for
 * @param {(actionId: string, input: object) => Promise<object>} shared.attempt the turn's way to an action (botTools.js),
 *   which parks archive_room, delete_room, take_person_out and delete_file on their cards
 * @param {{ chats: object, asPerson: () => Promise<object>, before: object[], files: object, place: object } | null} [shared.changes]
 *   what they change through: chatMembers.js and the person's call (personsCall), the reply's lines before it, the files
 *   and the bot's place in this chat; null in a warm-up, whose tools are never called
 */
export function buildRoomChanges({ seat, attempt, changes = null }) {
  const here = (chat) => String(chat.id) === String(seat.chat_id);
  function through() {
    if (!changes) throw new Error("This turn changes no rooms.");
    return changes;
  }
  /** The room named, by the name the person sees it by, or this chat; as the page shows it, with the person's call. */
  async function roomOf(room) {
    const { chats, files, asPerson } = through();
    const as = await asPerson();
    try {
      const named = String(room ?? "").trim();
      const chatId = named ? await files.transfer.chatNamed(named, { userId: String(seat.user_id) }, as) : String(seat.chat_id);
      return { chat: (await chats.get(chatId, as)).chat, as };
    } catch (error) {
      return refused(error);
    }
  }
  /** The change said before the reply, with its Undo: what the page runs, through Classic's routes, to put it back. */
  function said(text, undo) {
    // A personal change (pin, mute, put away, mark read) is the asker's alone: its Undo is theirs to press (botUndo.js).
    const forUserId = undo?.op === "place" ? { forUserId: String(seat.user_id) } : {};
    through().before.push({ kind: "event", role: "bot", body: { text, ...(undo ? { undo } : {}), ...forUserId } });
    return { status: "done", note: `Done, and said in a line with Undo: "${text}".` };
  }
  const unchanged = (note) => ({ status: "unchanged", note });
  /** Who may archive or delete a room, or take people out of it, as Classic's check says it (chatMembers.js requireManager). */
  const manages = (chat, as) => mayChangeBot(chat.madeBy, String(seat.user_id), as);
  const notManager = (verb) => ({ error: `Only the person who started this chat and the home's owners and admins can ${verb} it.` });

  /** Archive and delete: never done here, a card the person presses, refused first in Classic's words. */
  function roomCard(action, chat, as) {
    const words = roomWords(chat, here(chat));
    if (!manages(chat, as)) return notManager(VERBS[action]);
    if (chat.everyone) return { error: "The home's everyone chat isn't archived or deleted: everyone in the home is in it." };
    if (action === "archive_room") {
      if (chat.directBotId || chat.directPerson) return { error: "A chat with a person or a bot isn't archived: it stays in the person's list." };
      if (chat.kind === "private") return { error: "A Private room isn't archived: put_away hides it from the person's list instead." };
      if (chat.archivedAt) return unchanged(`${words} is archived already.`);
      return attempt("archive_room", { chatId: String(chat.id), title: chat.title || "" });
    }
    if (here(chat)) return { error: "This chat isn't deleted from inside it: the person deletes it from its card, or asks from another chat." };
    return attempt("delete_room", { chatId: String(chat.id), title: chat.title || "" });
  }

  async function roomSettings({ action, room, name: title }) {
    const found = await roomOf(room);
    if (found.error) return found;
    const { chat, as } = found;
    const { chats } = through();
    const words = roomWords(chat, here(chat));
    const personal = PERSONAL[action];
    try {
      if (personal) {
        if (!chat.place) return { error: `The person isn't in ${words}, so it has no place in their list to change.` };
        if (personal.field === "pinned" && chat.everyone) return { error: "The home's everyone chat is always pinned." };
        const now = personal.field === "pinned" ? chat.place.pinPosition != null : Boolean(chat.place[personal.field]);
        if (now === personal.value) return unchanged(`Nothing changed: ${words} was ${personal.done.toLowerCase()} already.`);
        await chats.changePlace(chat.id, { [personal.field]: personal.value }, as);
        return said(`${personal.done} ${words}`, { op: "place", chatId: String(chat.id), changes: { [personal.field]: now } });
      }
      if (action === "rename_room") {
        const name = String(title ?? "").trim();
        if (!name) return { error: "Give the room's new name in name." };
        if (name === chat.title) return unchanged(`It's called “${name}” already.`);
        await chats.change(chat.id, { title: name }, as);
        return said(`Renamed ${words} to “${name}”`, { op: "rename", chatId: String(chat.id), title: chat.title });
      }
      if (action === "join_in_on" || action === "join_in_off") {
        const on = action === "join_in_on";
        if (chat.botsJoinIn === on) return unchanged(`Nothing changed: the bots in ${words} ${on ? "join in" : "answer only when asked"} already.`);
        await chats.change(chat.id, { botsJoinIn: on }, as);
        const text = on ? `The bots in ${words} join in when useful now` : `The bots in ${words} answer only when asked now`;
        return said(text, { op: "joinIn", chatId: String(chat.id), on: !on });
      }
      return roomCard(action, chat, as);
    } catch (error) {
      return refused(error);
    }
  }

  async function roomMembers({ action, name, room }) {
    const found = await roomOf(room);
    if (found.error) return found;
    const { chat, as } = found;
    const { chats } = through();
    const words = roomWords(chat, here(chat));
    const wanted = sameName(name);
    if (action === "take_person_out") {
      const people = chat.people.filter((person) => sameName(person.name) === wanted);
      if (!people.length) return { error: `Nobody called "${name}" is in ${words}.` };
      if (people.length > 1) return { error: `More than one person in ${words} is called "${name}". Ask the person which one they mean.` };
      const [person] = people;
      if (String(person.userId) === String(seat.user_id)) return { error: "That's the person themselves: they leave a room from its card." };
      if (chat.everyone) return { error: "Everyone in the home is in this chat, so no one is taken out of it but by leaving the home." };
      if (chat.directBotId || chat.directPerson) return { error: "A one-to-one chat takes no one out." };
      if (!manages(chat, as)) return notManager("remove people from");
      return attempt("take_person_out", { chatId: String(chat.id), title: chat.title || "", person: { id: String(person.userId), name: person.name } });
    }
    const bot = chat.bots.find((entry) => sameName(entry.name) === wanted);
    if (!bot) return { error: `There's no bot called "${name}" in ${words}.` };
    try {
      if (action === "take_bot_out") {
        if (here(chat) && String(bot.botId) === String(seat.id)) {
          return { error: "You don't take yourself out while you answer here: the person does it from the room's card." };
        }
        await chats.removeBot(chat.id, bot.botId, as);
        return said(`Took ${bot.name} out of ${words}`, { op: "addBot", chatId: String(chat.id), botId: String(bot.botId) });
      }
      if (String(chat.leaderBotId) === String(bot.botId)) return unchanged(`${bot.name} leads ${words} already.`);
      await chats.chooseLeader(chat.id, bot.botId, as);
      const undo = chat.leaderBotId ? { op: "leader", chatId: String(chat.id), botId: String(chat.leaderBotId) } : null;
      return said(`${bot.name} leads ${words} now`, undo);
    } catch (error) {
      return refused(error);
    }
  }

  async function fileChange({ action, path: given, name }) {
    const { files, place } = through();
    const at = String(given ?? "").trim().replace(/(?<=.)\/+$/u, "");
    const folder = folderOf(at);
    if (!folder) return { error: "Name paths in /files/chat, /files/bot or /files/shared." };
    if (at === `/files/${folder}`) return { error: "Name a file or folder inside it, not one of the folders themselves." };
    const leaf = at.split("/").pop();
    // Where the page's Undo finds it, as the file browser names the bot's place in this chat.
    const where = { chatId: place.chatId == null ? null : String(place.chatId), botId: place.botId == null ? null : String(place.botId) };
    try {
      const real = await files.store.resolve(place, at, { reading: true }).catch(() => null);
      const there = real ? await lstat(real).catch(() => null) : null;
      if (action === "make_folder") {
        if (there) return unchanged(`${at} is there already.`);
        await files.store.makeFolder(place, at);
        await files.store.settle(place.homeId);
        return said(`Made the folder ${leaf}`, { op: "removeFolder", ...where, path: at });
      }
      if (!there) return { error: `${at} isn't there. list_files shows the files.` };
      if (action === "delete_file") return attempt("delete_file", { path: at, name: leaf, folder: there.isDirectory() });
      const renamed = String(name ?? "").trim();
      if (!renamed || /[/\\]/u.test(renamed) || renamed === "." || renamed === "..") {
        return { error: "Give rename_file the new name alone, without a folder: it stays where it is. move_file moves it." };
      }
      const to = `${at.slice(0, at.lastIndexOf("/"))}/${renamed}`;
      if (to === at) return unchanged(`It's called ${renamed} already.`);
      await files.store.move(place, at, to);
      await files.store.settle(place.homeId);
      // A page's versions and link follow it (D-74).
      await files.pages.pathChanged({ homeId: place.homeId, botId: place.botId, from: at, to });
      return said(`Renamed ${leaf} to ${renamed}`, { op: "moveFile", ...where, from: to, to: at });
    } catch (error) {
      return refused(error);
    }
  }

  return { roomSettings, roomMembers, fileChange };
}

/**
 * start_room (D-122): an action that always asks, on a card for the person the bot works for. Their yes makes the room
 * as them, with exactly the card's bots and people (the bot and the person among them) and the bot's brief as its first
 * message after the start line, its "@Name" for the room's bots kept as their mentions; the card then opens it, and the
 * bot the brief is for (`to`) answers it there by itself, once (botReplies.js answerBrief). A bot archived, or a person
 * who left the home, since the card was made is said, and nothing is made.
 */
export const ROOM_ACTIONS = Object.freeze({
  start_room: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ title }) => `start the room "${title}"`,
    question: ({ title, kind, bots, people }) =>
      `Start the ${kind === "public" ? "public" : "private"} room "${title}" with ${withWhom(people, bots)}?`,
    async run({ chats, call, userId, botId, answerBrief }, { title, kind, bots, people, brief, to = null }) {
      const proposer = bots.find((bot) => bot.id === String(botId));
      const said = withMentions({ text: mentionMarkers(String(brief).slice(0, BRIEF_LIMIT), bots) }, bots);
      try {
        const { chat } = await chats.create({
          kind,
          title,
          people: [...new Set([String(userId), ...people.map((person) => person.id)])],
          bots: [...new Set([String(botId), ...bots.map((bot) => bot.id)])]
        }, call, { opening: { botId: String(botId), botName: proposer?.name || "", text: said.text, mentions: said.mentions } });
        const answerer = bots.find((bot) => bot.id === String(to) && bot.id !== String(botId));
        if (answerer) answerBrief(String(chat.id), { botId: answerer.id, by: String(botId), userId: String(userId) }, call);
        return {
          kind: "event",
          role: "bot",
          body: {
            text: "Started the room",
            name: chat.title,
            detail: `Started the ${kind} room "${chat.title}" with ${withWhom(people, bots)}; your brief is its first message there. The person opens it from the card.`
          },
          card: { chatId: String(chat.id) }
        };
      } catch (error) {
        // A refusal says why (a bot archived or a person gone since the card); anything else is the card's.
        if (!(error?.statusCode < 500)) throw error;
        return { kind: "event", role: "system", body: { text: "The room wasn't started", detail: `${GONE[error.code] || error.message} The room wasn't started.` } };
      }
    }
  },
  /**
   * invite_bot (O22): an action that always asks, on a card for the person the bot works for. Their yes adds the bot to
   * the card's chat as them, through Invite's add (chatMembers.js addMembers), which refuses whoever may not add bots
   * there (requireMayInviteBots), a bot archived since the card, and the like: the card then says why, and nothing is
   * added. A bot that worked on hand-offs from the chat reads it from its first one's card (chatInvites.js).
   */
  invite_bot: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ bot }) => `bring ${bot.name} into this chat`,
    question: ({ bot, reads }) => `Bring ${bot.name} into this chat? ${READS[reads]}`,
    async run({ chats, call, chatId }, { bot }) {
      try {
        await chats.addMembers(String(chatId), { bots: [String(bot.id)] }, call);
        return {
          kind: "event",
          role: "bot",
          body: { text: "Brought in", name: bot.name, detail: `${bot.name} is in this chat now: mention it (@${bot.name}) and it answers here.` }
        };
      } catch (error) {
        // A refusal says why (the person may not add bots here, the bot was archived since the card); anything else is the card's.
        if (!(error?.statusCode < 500)) throw error;
        return { kind: "event", role: "system", body: { text: `${bot.name} wasn't brought in`, detail: `${error.message} ${bot.name} wasn't brought into this chat.` } };
      }
    }
  },
  /**
   * archive_room, delete_room and take_person_out (manage): actions that always ask, on a card for
   * the person the bot works for. Their yes does it as them, through Classic's own functions (chatMembers.js archive,
   * remove, removePerson), which refuse whoever may not, in their words, and nothing changes.
   */
  archive_room: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ title }) => `archive the room "${title}"`,
    question: ({ title }) => `Archive "${title}"? It becomes read-only for everyone in it, and its bots' recurring tasks there pause. It can be unarchived later.`,
    run: ({ chats, call }, { chatId, title }) => roomCardDone(() => chats.archive(String(chatId), call), "Archived", title, "wasn't archived")
  },
  delete_room: {
    alwaysAsks: true,
    reversible: () => false,
    describe: ({ title }) => `delete the room "${title}"`,
    question: ({ title }) => `Delete "${title}" for everyone, with all its messages, files and computers? This can't be undone.`,
    run: ({ chats, call }, { chatId, title }) => roomCardDone(() => chats.remove(String(chatId), call), "Deleted", title, "wasn't deleted")
  },
  take_person_out: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ person, title }) => `take ${person.name} out of "${title}"`,
    question: ({ person, title }) => `Take ${person.name} out of "${title}"?`,
    run: ({ chats, call }, { chatId, person }) =>
      roomCardDone(() => chats.removePerson(String(chatId), String(person.id), call), "Took out", person.name, "wasn't taken out")
  },
  /** delete_file (manage): a card that always asks; the yes deletes it as the file browser's Delete does. */
  delete_file: {
    alwaysAsks: true,
    reversible: () => false,
    describe: ({ name }) => `delete ${name}`,
    question: ({ name, path, folder }) => `Delete ${name}${folder ? " and everything in it" : ""} (${path})? This can't be undone.`,
    run: ({ files, place }, { path, name }) => roomCardDone(async () => {
      await files.store.remove(place, path);
      await files.store.settle(place.homeId);
      // A page that goes takes its link with it (D-74).
      await files.pages.pathChanged({ homeId: place.homeId, botId: place.botId, from: path, to: null });
    }, "Deleted", name, "wasn't deleted")
  }
});

/** What a room card's yes says once done, or, refused (who may, the everyone chat), why, with nothing changed. */
export async function roomCardDone(work, text, name, notDone) {
  try {
    await work();
    return { kind: "event", role: "bot", body: { text, name } };
  } catch (error) {
    if (!(error?.statusCode < 500)) throw error;
    return { kind: "event", role: "system", body: { text: `${name} ${notDone}`, detail: error.message } };
  }
}
