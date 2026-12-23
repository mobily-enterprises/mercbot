// readable-check: allow no-direct-knex - infrastructure: a one-off data move, run by hand outside the server: it reads which bot each old notes file is whose in three batched reads on the database connection, and writes the notes only through bot_notes' resource handle (records.notes)
// readable-check: allow sql-literal - infrastructure: the move's own batched reads, with every value bound
import { createDatabase } from "@jskit-ai/database-runtime/server/database";
import { createStandaloneResources } from "@jskit-ai/resource-runtime/server";
import { BOT_NOTES_LIMITS } from "./botNotes.js";
import { fileText } from "./fileTools.js";
import { NOTES_SEARCH, createNotesRepository } from "./records/notesRepository.js";
import { botNoteResource, botResource } from "./records/tableResources.js";

// `npm run notes:move [-- --write]` (D-305): bots used to keep what they learned in an "X notes" document in
// /files/chat; they keep notes of their own now. This moves each such file into the notes of the bot that kept it, as
// notes of that file's chat, then deletes the file.
// - Found: the files straight in each chat's folder named "<name> notes.md", "<name>-notes.txt" or ".docx", in any
//   case, in the homes whose files are on Mercbot's own storage. A home that keeps its files in its own storage (Google
//   Drive, WebDAV) is reported and left; so is one whose files are being moved, to be run again once the move ends.
// - Whose: the bot in that chat whose library template kept that document (LIBRARY_NOTES, as the templates named it),
//   or whose home template's tag or own name is <name>; else the bot that posted the file in that chat (the newest
//   files message naming it), unless that bot has a library template, whose notes are named exactly, so the file is a
//   document it made for someone; else nobody can tell, and the file is reported and left.
// - Read with read_file's own reader (fileText), so a .docx reads too; one that can't be read is reported and left.
//   Each line is a note, without the file's heading, its "One line per fact" line, blank lines and a leading "- " or
//   "* ". A line over a note's 500 characters is cut at its last sentence end before that; past the bot's 100 notes the
//   oldest lines are left out; a line the bot already noted in that chat is skipped. Each is counted, never dropped
//   silently.
// - Without --write it is a dry run: it reads, and writes nothing. With it, each file's notes are added, then the file
//   is deleted. A second run finds nothing left to move, and a run stopped between the two adds nothing again.
// - The report names homes, chats, files and bots and counts notes: it never prints a note's text, which is people's.

/**
 * The notes document each of Mercbot's library templates named in its Getting started skill ("in the "<X> notes"
 * document in /files/chat"), by its slug, as the templates were before bots kept notes of their own (D-305). Frozen
 * here: the templates no longer name them.
 */
const LIBRARY_NOTES = Object.freeze({
  "accessibility-checker": "Accessibility notes",
  "appointment-bookings": "Bookings notes",
  "blog-article-desk": "Blog notes",
  "brand-mention-digest": "Mentions notes",
  "brand-voice-editor": "Brand voice notes",
  "bug-triage-helper": "Triage notes",
  coach: "Coding notes",
  "competitor-watch": "Competitor watch notes",
  "customer-follow-up": "Follow-up notes",
  "deal-follow-ups": "Deal notes",
  "design-critique": "Critique notes",
  "expense-receipt-tidy": "Expenses notes",
  "failed-build-investigator": "Build notes",
  "family-chores-rota": "Chores notes",
  "habit-tracker": "Habit notes",
  "home-maintenance-log": "Home upkeep notes",
  "household-bills-tracker": "Bills notes",
  "job-description-writer": "Job advert notes",
  "job-search-helper": "Job search notes",
  "kids-activities-planner": "Activities notes",
  "language-practice-partner": "Language notes",
  learner: "Study notes",
  "meeting-recap-writer": "Recap notes",
  "money-check-in": "Money notes",
  "new-starter-onboarding": "Onboarding notes",
  "newsletter-writer": "Newsletter notes",
  "on-call-handover": "Handover notes",
  planner: "Planner notes",
  "plant-care": "Plant notes",
  "presentation-polisher": "Deck notes",
  "proposal-writer": "Proposal notes",
  "prospect-research": "Prospect notes",
  "pull-request-digest": "PR digest notes",
  "quote-writer": "Quote notes",
  "receipts-and-invoices": "Paperwork notes",
  "recruiting-coordinator": "Hiring notes",
  "release-notes-writer": "Release writing notes",
  "renewal-watch": "Renewal notes",
  "review-replies": "Review reply notes",
  "sales-call-prep": "Sales call notes",
  "school-admin-helper": "School notes",
  "shop-stock-keeper": "Stock notes",
  "social-post-calendar": "Publishing notes",
  "social-poster": "Posting notes",
  "stock-reorder-planner": "Reorder notes",
  "supplier-contract-tracker": "Contract notes",
  "team-check-in": "Check-in notes",
  "time-off-tracker": "Leave notes",
  "ux-copy-writer": "Copy notes",
  "website-enquiries": "Enquiry notes",
  "weekly-kpi-report": "KPI notes",
  "weekly-meal-planner": "Meal plan notes"
});

const CHAT = "/files/chat";
const USAGE = "Usage: npm run notes:move [-- --write]";
// "<name> notes.md", "<name>-notes.txt", "<name> Notes.DOCX".
const NOTES_FILE = /^(.+?)[ -]notes\.(md|txt|docx)$/iu;
// The line the notes files began with under their heading.
const FILE_HINT = /^one line per fact, newest last\.?$/iu;
// A note's smallest text (bot_notes' check: three characters, one not a space).
const SHORTEST = 3;

/** A name compared as the files named it: in any case, without spaces and hyphens ("Brand voice" = "brand-voice"). */
const plain = (name) => String(name ?? "").toLowerCase().replace(/[\s-]+/gu, "");
// Each library template's notes document by its plain <name> ("Coding notes" → "coding").
const LIBRARY_NAMES = new Map(Object.entries(LIBRARY_NOTES).map(([slug, document]) => [slug, plain(document.replace(/ notes$/u, ""))]));

/**
 * bot_notes and bots, owned outside a server, for the move: the notes repository a server's records use, and the
 * system context each home's writes are made in.
 * @param {import("knex").Knex} knex
 */
export async function standaloneNotes(knex) {
  const { resources, systemContext } = await createStandaloneResources({
    knex,
    feature: "mercbot.notes-move",
    owns: [{ resource: botNoteResource, searchSchema: NOTES_SEARCH }, botResource],
    systemScope: "move each bot's old notes files into its notes, in every home"
  });
  return { notes: createNotesRepository(resources), systemContext };
}

/** A line over a note's limit, cut at its last sentence end before it (else its last space, else at the limit). */
function cutLine(line) {
  const head = Array.from(line).slice(0, BOT_NOTES_LIMITS.note).join("");
  const ends = [...head.matchAll(/[.!?](?=\s|$)/gu)];
  const at = ends.length ? ends.at(-1).index + 1 : head.lastIndexOf(" ");
  return (at >= SHORTEST ? head.slice(0, at) : head).trim();
}

/**
 * A notes file's text as notes, oldest first, as the files kept them (newest last): `{ texts, cut, short }`, `cut`
 * the lines cut to a note's length and `short` those too short to be one.
 * @param {string} text
 */
function notesOf(text) {
  const texts = [];
  let cut = 0;
  let short = 0;
  for (const raw of String(text).split(/\r?\n/u)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || FILE_HINT.test(trimmed)) continue;
    let line = trimmed.replace(/^[-*]\s+/u, "").trim();
    // Characters as the database counts them (bot_notes' check), not UTF-16 code units.
    const characters = Array.from(line).length;
    if (characters < SHORTEST) {
      short += 1;
      continue;
    }
    if (characters > BOT_NOTES_LIMITS.note) {
      line = cutLine(line);
      cut += 1;
    }
    texts.push(line);
  }
  return { texts, cut, short };
}

/**
 * Every chat, with its home's storage as the files package answers it (`storageOf`, one call for every home, which reads
 * a thousand homes at a time): a read of the chats, and one for each thousand homes.
 * @param {import("knex").Knex} knex
 * @param {(homeIds: string[]) => Promise<Map<string, { kind: string, moveStatus: string | null }>>} storageOf
 */
async function chatsWithStorage(knex, storageOf) {
  const chats = await knex("conversations")
    .select({ chatId: "id", homeId: "workspace_id", kind: "kind" })
    .orderBy([{ column: "workspace_id" }, { column: "id" }]);
  const storage = await storageOf([...new Set(chats.map((chat) => String(chat.homeId)))]);
  return chats.map((chat) => {
    const kept = storage.get(String(chat.homeId));
    return { ...chat, storage: kept?.kind ?? null, moveStatus: kept?.moveStatus ?? null };
  });
}

/** The bots in some chats, with their library template and their home template's tag: one read. */
function botsInChats(knex, chatIds) {
  return knex("chat_bots as cb")
    .join("bots as b", "b.id", "cb.bot_id")
    .leftJoin("home_templates as t", "t.id", "b.home_template_id")
    .whereIn("cb.conversation_id", chatIds)
    .select({ chatId: "cb.conversation_id", botId: "b.id", name: "b.name", library: "b.library_template", tag: "t.tag" });
}

/** Who posted each of some files in their chats: the newest files message naming each path, its bot. One read. */
async function postersOf(knex, files) {
  if (!files.length) return new Map();
  const { rows } = await knex.raw(
    `SELECT DISTINCT ON (m.conversation_id, f.file ->> 'path') m.conversation_id AS chat_id, f.file ->> 'path' AS path, m.author_bot_id AS bot_id
       FROM messages m
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.body -> 'files') = 'array' THEN m.body -> 'files' ELSE '[]'::jsonb END) AS f(file)
      WHERE m.kind = 'files' AND m.author_bot_id IS NOT NULL
        AND m.conversation_id = ANY(?::bigint[]) AND f.file ->> 'path' = ANY(?::text[])
      ORDER BY m.conversation_id, f.file ->> 'path', m.id DESC`,
    [[...new Set(files.map((file) => file.chatId))], [...new Set(files.map((file) => file.path))]]
  );
  return new Map(rows.map((row) => [`${row.chat_id} ${row.path}`, String(row.bot_id)]));
}

/** The notes the bots already hold: how many each, and their texts by bot and chat. One read. */
async function notesHeld(knex, botIds) {
  const held = new Map();
  const texts = new Map();
  if (!botIds.length) return { held, texts };
  const rows = await knex("bot_notes").whereIn("bot_id", botIds).select({ botId: "bot_id", chatId: "conversation_id", text: "text" });
  for (const row of rows) {
    held.set(String(row.botId), (held.get(String(row.botId)) ?? 0) + 1);
    const key = `${row.botId} ${row.chatId}`;
    if (!texts.has(key)) texts.set(key, new Set());
    texts.get(key).add(row.text);
  }
  return { held, texts };
}

/** The bot whose notes a file is (see the file header), or null. */
function ownerOf(file, botsByChat, posters) {
  const bots = botsByChat.get(file.chatId) ?? [];
  const named = bots.filter((bot) => [LIBRARY_NAMES.get(bot.library), plain(bot.tag), plain(bot.name)].includes(file.name));
  const ids = [...new Set(named.map((bot) => String(bot.botId)))];
  if (ids.length === 1) return ids[0];
  // A library template names its notes document exactly (LIBRARY_NOTES): a file its bot posted under another name is
  // a document it made for someone ("Meeting notes.md"), never its notes, so only another bot's posting counts.
  const poster = posters.get(`${file.chatId} ${file.path}`) ?? null;
  return poster && !bots.some((bot) => String(bot.botId) === poster && bot.library) ? poster : null;
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A moved file's report line: its counts, never its notes. */
function movedLine(file, write, counts) {
  const skipped = [
    counts.already && `${counts.already} already noted`,
    counts.overLimit && `${counts.overLimit} past the bot's ${BOT_NOTES_LIMITS.bot} notes`,
    counts.short && `${counts.short} too short`
  ].filter(Boolean);
  return `home ${file.homeId}, chat ${file.chatId}, ${file.path}: bot ${file.botId}, ` +
    `${plural(counts.added, "note")} ${write ? "added" : "to add"}` +
    `${skipped.length ? `, skipped ${skipped.join(", ")}` : ""}` +
    `${counts.cut ? `, ${plural(counts.cut, "line")} cut to ${BOT_NOTES_LIMITS.note} characters` : ""}` +
    `, ${write ? (counts.deleted ? "deleted" : "not deleted") : "would be deleted"}`;
}

const leftLine = (file, why) => `home ${file.homeId}, chat ${file.chatId}, ${file.path}: left, ${why}`;

/**
 * The texts a file adds to its bot in its chat, newest kept: those it hasn't noted there, up to its room. Updates what
 * the bot holds, so the run's next file counts them.
 */
function plannedFor(file, texts, notes) {
  const key = `${file.botId} ${file.chatId}`;
  const there = notes.texts.get(key) ?? new Set();
  const fresh = [...new Set(texts)].filter((text) => !there.has(text));
  const room = Math.max(0, BOT_NOTES_LIMITS.bot - (notes.held.get(file.botId) ?? 0));
  const kept = room ? fresh.slice(-room) : [];
  notes.held.set(file.botId, (notes.held.get(file.botId) ?? 0) + kept.length);
  notes.texts.set(key, new Set([...there, ...kept]));
  return { kept, already: texts.length - fresh.length, overLimit: fresh.length - kept.length };
}

/**
 * The move itself (see the file header), on a database and a file store already open. Answers its exit code: 0 when
 * every notes file found was moved (or would be), 1 when one was left or a home's files couldn't be looked at.
 * @param {object} options
 * @param {import("knex").Knex} options.knex the database, for the batched reads
 * @param {import("./types.js").BotRecords["notes"]} options.notes bot_notes' repository (standaloneNotes)
 * @param {(reason: string) => { forWorkspace: (homeId: string) => object }} options.systemContext its system context
 * @param {object} options.store the file store, every home's files on Mercbot's own storage
 * @param {(homeIds: string[]) => Promise<Map<string, { kind: string, moveStatus: string | null }>>} options.storageOf
 *   where homes keep their files, the files package's answer (standaloneFiles' storageOf)
 * @param {object} options.apps the office apps, which read a .docx
 * @param {boolean} [options.write] do it; else a dry run
 * @param {(line: string) => void} options.print
 */
export async function moveNotes({ knex, notes, systemContext, store, storageOf, apps, write = false, print }) {
  let problems = 0;
  const chats = await chatsWithStorage(knex, storageOf);
  const skipped = new Set();
  const found = [];
  for (const chat of chats) {
    const homeId = String(chat.homeId);
    if (chat.moveStatus === "running" || (chat.storage && chat.storage !== "mercbot")) {
      if (skipped.has(homeId)) continue;
      skipped.add(homeId);
      if (chat.moveStatus === "running") {
        problems += 1;
        print(`home ${homeId}: left, its files are being moved to other storage; run this again once the move ends`);
      } else {
        print(`home ${homeId}: left, it keeps its files in its own storage (${chat.storage})`);
      }
      continue;
    }
    const place = store.placeFor({ homeId, chatId: chat.chatId, chatKind: chat.kind });
    let listed;
    try {
      // Only the files straight in the chat's folder, named with "notes", however many it holds.
      listed = await store.listFolder(place, CHAT, { q: "notes" });
    } catch (error) {
      problems += 1;
      print(`home ${homeId}, chat ${chat.chatId}: left, its files couldn't be looked at: ${error?.message ?? error}`);
      continue;
    }
    for (const entry of listed.entries) {
      const match = !entry.folder && entry.path.slice(CHAT.length + 1).match(NOTES_FILE);
      if (match) found.push({ homeId, chatId: String(chat.chatId), place, path: entry.path, name: plain(match[1]) });
    }
  }

  const chatIds = [...new Set(found.map((file) => file.chatId))];
  const botsByChat = new Map();
  for (const bot of chatIds.length ? await botsInChats(knex, chatIds) : []) {
    const chatId = String(bot.chatId);
    if (!botsByChat.has(chatId)) botsByChat.set(chatId, []);
    botsByChat.get(chatId).push(bot);
  }
  const unnamed = found.filter((file) => !ownerOf(file, botsByChat, new Map()));
  const posters = await postersOf(knex, unnamed);
  for (const file of found) file.botId = ownerOf(file, botsByChat, posters);
  const held = await notesHeld(knex, [...new Set(found.map((file) => file.botId).filter(Boolean))]);

  const settled = new Set();
  for (const file of found) {
    if (!file.botId) {
      problems += 1;
      print(leftLine(file, "can't tell whose notes these are"));
      continue;
    }
    let text = null;
    try {
      text = await fileText({ apps, store }, file.place, file.path);
    } catch (error) {
      text = null;
      file.readError = error?.message ?? String(error);
    }
    if (text === null) {
      problems += 1;
      print(leftLine(file, `it couldn't be read${file.readError ? `: ${file.readError}` : ""}`));
      continue;
    }
    const { texts, cut, short } = notesOf(text);
    const planned = plannedFor(file, texts, held);
    const counts = { added: planned.kept.length, already: planned.already, overLimit: planned.overLimit, cut, short, deleted: false };
    if (write) {
      try {
        const options = { context: systemContext("move a bot's old notes file into its notes").forWorkspace(file.homeId) };
        const done = await notes.addMany({ botId: file.botId, chatId: file.chatId, texts: planned.kept }, BOT_NOTES_LIMITS.bot, options);
        Object.assign(counts, { added: done.added, already: counts.already + done.already, overLimit: counts.overLimit + done.overLimit });
      } catch (error) {
        problems += 1;
        print(leftLine(file, `its notes couldn't be added: ${error?.message ?? error}`));
        continue;
      }
      try {
        await store.remove(file.place, file.path);
        counts.deleted = true;
      } catch (error) {
        // Gone meanwhile is deleted all the same.
        counts.deleted = error?.code === "files_file_gone";
        if (!counts.deleted) problems += 1;
      }
      if (counts.deleted) settled.add(file.homeId);
    }
    print(movedLine(file, write, counts));
  }
  // The deletions reach where the files are kept (the files bucket), a home at a time.
  for (const homeId of settled) await store.settle(homeId);
  print(found.length ? `${plural(found.length, "notes file")} found.` : "No notes files found.");
  if (!write) print("A dry run: nothing was changed. Add --write to move them.");
  return problems ? 1 : 0;
}

/**
 * The command (`npm run notes:move [-- --write]`), run with the server's own environment, from the app's folder:
 * `openFiles` opens the file store as a script uses it (@local/files' standaloneFiles), refusing a files bucket's
 * working copy that isn't an empty folder of its own. Answers its exit code: moveNotes', or 2 when it can't start.
 * @param {{ argv: string[], env: Record<string, string | undefined>, print: (line: string) => void,
 *   warn: (line: string) => void, openFiles: (options: { env: object, knex: object }) => Promise<{ store: object,
 *   apps: object, storageOf: (homeIds: string[]) => Promise<Map<string, object>>, stop: () => Promise<void> }> }} options
 */
export async function runNotesMove({ argv, env, print, warn, openFiles }) {
  const write = argv.includes("--write");
  if (argv.some((arg) => arg !== "--write")) {
    warn(USAGE);
    return 2;
  }
  // Mercbot's database is PostgreSQL, reached as a server reaches it.
  const { knex } = createDatabase({ driver: { DIALECT_ID: "pg" }, env });
  let files = null;
  try {
    try {
      files = await openFiles({ env, knex });
    } catch (error) {
      warn(`Nothing was moved: ${error?.message ?? error}`);
      return 2;
    }
    const { notes, systemContext } = await standaloneNotes(knex);
    return await moveNotes({ knex, notes, systemContext, store: files.store, storageOf: files.storageOf, apps: files.apps, write, print });
  } catch (error) {
    warn(`The move stopped: ${error?.message ?? error}`);
    return 1;
  } finally {
    // What was deleted here reaches the files bucket before the command ends.
    await files?.stop();
    await knex.destroy();
  }
}
