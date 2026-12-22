import { likeLiteral } from "@local/account/like-literal";
// The filters the bots' repositories read by beyond each table's own search fields (records/tableResources.js): id
// lists, id bounds and the few values kept inside a message body. Server-only: they go in BotRecordsFeature's owns.

export const idList = (actualField) => Object.freeze({ type: "array", actualField, filterOperator: "in", items: { type: "id" } });
/**
 * Exact pairs of two id fields, each `"<first>:<second>"` (D-133's notifications: a person's place in a chat, or their
 * notifications for it), so a read of several people in several chats gets those pairs and not every combination.
 */
export const idPairs = (first, second) => Object.freeze({
  type: "array",
  items: { type: "string", maxLength: 50 },
  applyFilter(query, pairs, { column }) {
    const valid = pairs.map((pair) => String(pair).split(":")).filter((ids) => ids.length === 2 && ids.every((id) => /^\d+$/u.test(id)));
    if (!valid.length) query.whereRaw("false");
    else query.whereIn([column(first), column(second)], valid);
  }
});
const idBound = (filterOperator) => Object.freeze({ type: "id", actualField: "id", filterOperator });

/** A value kept as text in the message body (a JSON object): `compare` writes the comparison, its key literal in the SQL. */
const bodyText = (compare) => Object.freeze({
  type: "string",
  applyFilter(query, input, { column }) {
    compare(query, column("body"), String(input));
  }
});

/** Text as LIKE matches it as written: its own wildcards (and the escape) match themselves. */
const likeText = (text) => likeLiteral(String(text).trim());

/**
 * The chats whose name matches `patternOf(text)` (ILIKE, in any case) as a person sees it: a room by its title, a direct
 * chat by its bot's name, a chat between two people by either's name (a display name, else the email before its @;
 * personName): the caller, one of them, tells which is the other. The bots and people are read through their owners'
 * join sources, in the caller's scope. `seenBy`: the input is `<person's id>:<name>`, and a chat between two people
 * matches by the other's name only, as that person sees it, so their own name never matches every chat of theirs.
 * @param {(text: string) => string} patternOf
 * @param {{ seenBy?: boolean }} [how]
 */
const chatNamed = (patternOf, { seenBy = false } = {}) => Object.freeze({
  type: "string",
  joinSources: { bot: ({ owned }) => owned.bots, person: ({ requires }) => requires.profiles },
  applyFilter(query, input, { column, joinSource }) {
    const given = String(input);
    const me = seenBy ? given.slice(0, Math.max(0, given.indexOf(":"))) : null;
    if (seenBy && !/^\d+$/u.test(me)) {
      query.whereRaw("false");
      return;
    }
    const pattern = patternOf(seenBy ? given.slice(me.length + 1) : given);
    const bot = joinSource("bot");
    const botNamed = bot.query.whereRaw("?? = ??", [bot.column("id"), column("directBotId")]).whereRaw("?? ilike ?", [bot.column("name"), pattern]);
    const personNamed = (field) => {
      const person = joinSource("person");
      return person.query.whereRaw("?? = ??", [person.column("id"), column(field)])
        .whereRaw("coalesce(nullif(??, ''), split_part(??, '@', 1)) ilike ?", [person.column("displayName"), person.column("email"), pattern]);
    };
    const named = seenBy
      ? (people) => people.where((theirs) => theirs.where(column("directUserId"), me).whereExists(personNamed("directPersonId")))
          .orWhere((theirs) => theirs.where(column("directPersonId"), me).whereExists(personNamed("directUserId")))
      : (people) => people.whereExists(personNamed("directUserId")).orWhereExists(personNamed("directPersonId"));
    query.where((either) => either
      .whereRaw("?? ilike ?", [column("title"), pattern])
      .orWhereExists(botNamed)
      .orWhere((pair) => pair.whereNotNull(column("directPersonId")).where(named)));
  }
});

const isSet = (field) => Object.freeze({
  type: "boolean",
  applyFilter(query, input, { column }) {
    if (input) query.whereNotNull(column(field));
    else query.whereNull(column(field));
  }
});

export const CHAT_SEARCH = Object.freeze({
  // An app's chat with the Builder, or any other.
  app: isSet("appId"),
  // Archived chats, or those that aren't.
  archived: isSet("archivedAt"),
  // The chats archived at this moment: those an app's removal put away, which come back with it (D-149).
  archivedAtExactly: Object.freeze({ type: "dateTime", actualField: "archivedAt", filterOperator: "=" }),
  // An app's chats: its Builder's (appId) and each person's with its bot (botAppId).
  ofApp: Object.freeze({
    type: "string",
    applyFilter(query, appId, { column }) {
      query.where((either) => either.where(column("appId"), appId).orWhere(column("botAppId"), appId));
    }
  }),
  // A direct chat (one person's with one bot), or any other.
  direct: isSet("directBotId"),
  // The direct chats of these people (with directBotId, each one's with that bot: ux_conversations_direct).
  directUserIds: idList("directUserId"),
  // A chat between two people, or any other.
  directPerson: isSet("directPersonId"),
  // The chats made before one: the next page of a list read newest first.
  beforeId: idBound("<"),
  // A chat at this step of its onboarding script: what moves it on writes only while it's still there.
  onboardingStep: Object.freeze({ type: "string", actualField: "onboardingStep", filterOperator: "=" }),
  // The chats named so, in any case, as a person sees them (the file browser's search): a room by its title, a direct
  // chat by its bot's name or its people's (chatNamed). `namedExactly`: the whole name (a transfer card's room);
  // `namedExactlyBy`: the whole name as one person sees it, `<their id>:<name>`.
  named: chatNamed((text) => `%${likeText(text)}%`),
  namedExactly: chatNamed(likeText),
  namedExactlyBy: chatNamed(likeText, { seenBy: true }),
  // The chats a bot in this chat may read (D-112): the migration's readable_from(chat).
  readableFrom: Object.freeze({
    type: "id",
    applyFilter(query, input, { column }) {
      query.whereRaw(`?? in (select readable_from(?))`, [column("id"), String(input)]);
    }
  })
});

/**
 * The places in the chats that `where` narrows, read through the chats' own join source in the caller's scope: what
 * leaves a person's archived chats out of their list, or lists them alone.
 * @param {"boolean" | "string"} type
 * @param {(chats: import("knex").Knex.QueryBuilder, column: (field: string) => string, input: any) => void} where
 */
const inChats = (type, where) => Object.freeze({
  type,
  joinSources: { chat: ({ owned }) => owned.conversations },
  applyFilter(query, input, { column, joinSource }) {
    const chat = joinSource("chat");
    const there = chat.query.whereRaw("?? = ??", [chat.column("id"), column("conversationId")]);
    where(there, chat.column, input);
    query.whereExists(there);
  }
});

export const CHAT_PERSON_SEARCH = Object.freeze({
  conversationIds: idList("conversationId"),
  // Places in archived chats (true), or in chats in use (false).
  inArchived: inChats("boolean", (chats, column, archived) => {
    if (archived) chats.whereNotNull(column("archivedAt"));
    else chats.whereNull(column("archivedAt"));
  }),
  // Places in chats whose title has the typed letters in order, in any case (the search palette's loose match).
  inTitled: inChats("string", (chats, column, text) => {
    const letters = [...String(text).trim()].map(likeLiteral);
    chats.whereRaw("?? ilike ?", [column("title"), `%${letters.join("%")}%`]);
  }),
  userIds: idList("userId"),
  // Exact places, each "<chat id>:<user id>".
  places: idPairs("conversationId", "userId"),
  // Everyone in the chat but this person: who a new message marks unread.
  notUserId: Object.freeze({
    type: "id",
    applyFilter(query, id, { column }) {
      query.whereNot(column("userId"), id);
    }
  }),
  // Everyone but these people: who has a place in a home's chats but is no longer one of its active members.
  notUserIds: Object.freeze({
    type: "array",
    items: { type: "id" },
    applyFilter(query, ids, { column }) {
      query.whereNotIn(column("userId"), ids.map(String));
    }
  }),
  // A pinned chat: the person's pins, in their order.
  pinned: isSet("pinPosition"),
  // Mentioned in the chat since they last read it (D-114): a later mention keeps the first one's time.
  mentioned: isSet("mentionedAt")
});

export const CHAT_BOT_SEARCH = Object.freeze({
  conversationIds: idList("conversationId"),
  botIds: idList("botId")
});

/** A person's open choice card (MESSAGE_SEARCH's openCardFor), with `unaddressed` one that names no one too. */
const openCard = (unaddressed) => Object.freeze({
  type: "id",
  applyFilter(query, userId, { column }) {
    const body = column("body");
    query
      .whereRaw("?? = 'choice' and ?? ->> 'chosen' is null and ?? ->> 'inactive' is null", [column("kind"), body, body])
      .where((mine) => {
        mine.whereRaw("?? -> 'for' ->> 'id' = ?", [body, String(userId)]);
        if (unaddressed) mine.orWhereRaw("?? -> 'for' is null", [body]);
      });
  }
});

export const MESSAGE_SEARCH = Object.freeze({
  // A page before the oldest message shown, the messages past a summary, and a window of lines around one (read_chat).
  beforeId: idBound("<"),
  afterId: idBound(">"),
  atMostId: idBound("<="),
  kinds: Object.freeze({ type: "array", actualField: "kind", filterOperator: "in", items: { type: "string" } }),
  // A person's read of a chat: every line but those for someone else (a line for one person, plan item 17).
  seenBy: Object.freeze({
    type: "id",
    applyFilter(query, id, { column }) {
      query.where((either) => either.whereNull(column("forUserId")).orWhere(column("forUserId"), id));
    }
  }),
  // A read for nobody (a system context's): the lines for everyone alone.
  forEveryone: Object.freeze({
    type: "boolean",
    applyFilter(query, everyone, { column }) {
      if (everyone) query.whereNull(column("forUserId"));
    }
  }),
  // A chat's catch-up: the messages a transaction changed since the page's cursor (the trigger-kept xid8 stamp).
  changedSince: Object.freeze({ type: "xid8", actualField: "changed", filterOperator: ">=" }),
  // The person's message as their page sent it (D-19), a routine run's message (D-57) and a card's status, claimed
  // once (a draft being sent).
  clientId: bodyText((query, body, value) => query.whereRaw("?? ->> 'clientId' = ?", [body, value])),
  routineId: bodyText((query, body, value) => query.whereRaw("?? ->> 'routine' = ?", [body, value])),
  bodyStatus: bodyText((query, body, value) => query.whereRaw("?? ->> 'status' = ?", [body, value])),
  // A person's open choice card, one typing closes (botChat.js, R4, amended 2026-12-12): neither answered nor closed,
  // and for them (`for`); or also, in their one-to-one chat with its bot, one that names no one. Its conditions are
  // ix_messages_open_choice's own, written out, so the newest is read by that index however many cards were answered.
  openCardFor: openCard(false),
  openOrUnaddressedCardFor: openCard(true),
  // A bot's share cards still open for some places (`share.to`), which a newer one replaces (replaceCards). With
  // a chat's id, ix_messages_open_choice reads them, as its conditions are among these.
  openShareTo: Object.freeze({
    type: "array",
    items: { type: "string", maxLength: 500 },
    applyFilter(query, places, { column }) {
      const body = column("body");
      query
        .whereRaw("?? ->> 'purpose' = 'share-file' and ?? ->> 'chosen' is null and ?? ->> 'inactive' is null", [body, body, body])
        .whereRaw("?? -> 'share' ->> 'to' = any(?::text[])", [body, places.map(String)]);
    }
  }),
  // A page's cards, deleted from the Library together, and the cards that name one slug (rewriteCards).
  bodyPath: bodyText((query, body, value) => query.whereRaw("?? ->> 'path' = ?", [body, value])),
  bodySlug: bodyText((query, body, value) => query.whereRaw("?? ->> 'slug' = ?", [body, value])),
  // What one bot made, in every chat it's in: the messages it wrote (D-112).
  madeBy: Object.freeze({ type: "id", actualField: "authorBotId", filterOperator: "=" }),
  // The messages some bots wrote: which of a reply's bots already answered (botReplies.js answeredBy).
  authorBotIds: idList("authorBotId"),
  // The messages of some chats.
  conversationIds: idList("conversationId"),
  // A line said in words, a person's or a bot's: not Mercbot's own, nor a bot's one-line lead (what read_chat reads).
  spoken: Object.freeze({
    type: "boolean",
    applyFilter(query, _spoken, { column }) {
      query
        .whereNot(column("role"), "system")
        .whereRaw("coalesce(?? ->> 'text', '') <> ''", [column("body")])
        .whereRaw("?? ->> 'lead' is null", [column("body")]);
    }
  }),
  // A made message holding a Library pin: its own (a page, chart or view), or one of its files' or pictures'.
  pinned: Object.freeze({
    type: "boolean",
    applyFilter(query, input, { column }) {
      const holdsPin = (where) => where
        .whereRaw("?? @> ?::jsonb", [column("body"), JSON.stringify({ pinned: true })])
        .orWhereRaw("?? @> ?::jsonb", [column("body"), JSON.stringify({ files: [{ pinned: true }] })])
        .orWhereRaw("?? @> ?::jsonb", [column("body"), JSON.stringify({ images: [{ pinned: true }] })]);
      if (input) query.where(holdsPin);
      else query.whereNot(holdsPin);
    }
  })
});

export const BOT_SEARCH = Object.freeze({
  // The bots pointing at some of the home's templates (D-98): how many use each.
  homeTemplateIds: idList("homeTemplateId"),
  // The bots following some of Mercbot's templates (D-105): a team leaves out the ones the home has.
  libraryTemplates: Object.freeze({ type: "array", actualField: "libraryTemplate", filterOperator: "in", items: { type: "string" } }),
  // The bots following none of these of Mercbot's templates (or none at all): the welcome chat leaves out the bots the
  // starter apps come with (D-277).
  notLibraryTemplates: Object.freeze({
    type: "array",
    items: { type: "string" },
    applyFilter(query, slugs, { column }) {
      query.where((either) => either.whereNull(column("libraryTemplate")).orWhereNotIn(column("libraryTemplate"), slugs.map(String)));
    }
  }),
  // The home's main bot: the one that is replaced when another becomes it.
  isMain: Object.freeze({ type: "boolean", actualField: "isMain" }),
  // Archived bots (D-108), or those that aren't: an archive or unarchive writes only a bot that isn't one yet.
  archived: isSet("archivedAt"),
  // A bot named in any case: a bot asks another by name (directory.js botNamed).
  nameInAnyCase: Object.freeze({
    type: "string",
    applyFilter(query, input, { column }) {
      query.whereRaw("lower(??) = lower(?)", [column("name"), String(input)]);
    }
  }),
  // Every bot but this one: a bot asking another by name never finds itself (directory.js botNamed).
  notId: Object.freeze({
    type: "id",
    applyFilter(query, id, { column }) {
      query.whereNot(column("id"), id);
    }
  })
});

/** person_blocks filters beyond its `search: true` fields (blockRepository.js, D-227): several blockers, several blocked people. */
export const BLOCK_SEARCH = Object.freeze({
  userIds: idList("userId"),
  blockedUserIds: idList("blockedUserId")
});
