import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { calculatedUsing, isRollup } from "../shared/calculated.js";
import { allows, accessOf, isManagerRole, levelWords, ownerFieldOf } from "../shared/tableAccess.js";
import { homeIdOf } from "./callOptions.js";
import { remembered } from "./operationMemo.js";
import { NO_RECORDS, isFenced, linkedRows } from "./visitorAccess.js";
import { bothWhere } from "./sqlPlan.js";
import { GateError } from "./validate.js";

// The data gate's keeper of private tables (D-138): who a gate ctx is (a member, the person a bot works for or a job runs
// as; a public app's visitor, whom visitor access holds instead), worked out once a ctx, and whether they may read or
// change a table's records. Every read and write of records comes through the gate, so this is the one place it's kept.
// A call made for a chat (a bot's, `ctx.chatReaders`) also keeps D-112's one reading rule: what the bot finds, everyone
// who can open the chat reads, so a private table is reached only when every one of them may read it. A screen's,
// a button's or a rule's script (`ctx.author`) also reaches a private table only as far as whoever made it live may,
// whoever uses it (D-138, amended 2026-12-23): a member's script never reads, for an owner, what the member can't. Nor,
// once it read a personal table's records (D-145, each the person's using it), does it change a shared table in that
// run, where everyone would read them, or send them out of the home or to anyone but its person (refuseSendingOut, D-145,
// amended 2026-12-23); an owner's or an admin's script, or a job, may.

/**
 * The refusal of a private table in a chat someone may open who may not read it (D-112), in the words a bot reads.
 * @param {{ label: string }} table
 */
const notForThisChat = (table) =>
  new GateError(403, `${table.label} is private, and not everyone who can open this chat may see its records, so you can't use it here: ` +
    "say so, and that it can be used in a chat whose people may all see it.", { code: "apps_table_private", params: { table: table.label } });

/**
 * The refusal of a private table to a script made live by someone who may not reach it, whoever runs it, or in a draft's
 * preview (`saved`) to a draft's script last saved by such a person (D-138, amended 2026-12-23).
 * @param {{ label: string }} table
 * @param {"read" | "change"} mode
 * @param {boolean} saved
 */
const notForItsAuthor = (table, mode, saved) => {
  const verb = mode === "change" ? "change" : "see";
  const words = saved
    ? `${table.label} is private, and this draft's script was last saved by someone who may not ${verb} its records, ` +
      `so its preview can't ${verb} them for anyone: an owner or admin who checks the script can save it again to let it.`
    : `${table.label} is private, and this app's script was made live by someone who may not ${verb} its records, ` +
      `so it can't ${verb} them for anyone: an owner or admin who checks the script can publish the app to let it.`;
  return new GateError(403, words, {
    code: "apps_table_private",
    params: { table: table.label }
  });
};

/**
 * Whether everyone who can open a chat (`readers`, each `{ person, role }`) may read a table's records (D-112, D-138): a
 * table open to everyone always; a private one only when every one of them may, and never when who they are can't be
 * told (null).
 * @param {object} table
 * @param {Array<{ person: string, role: string }> | null} readers
 */
export function readableByAll(table, readers) {
  if (accessOf(table).read === "everyone") return true;
  return Array.isArray(readers) && readers.every((who) => allows(table, who, "read"));
}

/**
 * The person a gate ctx acts as or for, from the call itself, never its input: a member's own call, the person a bot works
 * for (its turn's call), a job's person (`ctx.person`, null once they left); null for a visitor or a call naming nobody.
 * @param {object} ctx
 * @returns {string | null}
 */
export function actingPerson(ctx) {
  if (ctx.visitor || isFenced(ctx)) return null;
  const person = Object.hasOwn(ctx, "person") ? ctx.person : resolveAuditActorId(ctx.options?.context);
  return person ? String(person) : null;
}

/**
 * The refusal of a change to a shared table by a member's script that read a personal table's records in its run (D-145,
 * amended 2026-12-23).
 * @param {{ label: string }} table the shared table
 * @param {string} personal the personal table's label
 */
const notAfterPersonal = (table, personal) =>
  new GateError(403, `This app's script read records of ${personal}, which each person keeps to themselves, so it can't change ` +
    `${table.label}, which everyone shares, in the same run: an owner or admin who checks the script can publish the app to let it.`, {
    code: "apps_personal_shared",
    params: { table: table.label, personal }
  });

/**
 * The refusal of a host call that would send what a member's script read of a personal table out of the home or to
 * someone else (D-145, amended 2026-12-23).
 * @param {string} personal the personal table's label
 * @param {string} what what the script can't do, as "use web.fetch"
 */
const notSentOut = (personal, what) =>
  new GateError(403, `This app's script read records of ${personal}, which each person keeps to themselves, so it can't ${what} ` +
    "in the same run, which could send them on: an owner or admin who checks the script can publish the app to let it.", {
    code: "apps_personal_out",
    params: { personal }
  });

/**
 * @param {object} dependencies
 * @param {(tableIdOrKey: string, options: object, how?: { forWrite?: boolean }) => Promise<{ table: object, tables: object[] }>}
 *   dependencies.tableFor the gate's table lookup
 * @param {(userId: string, options: object) => Promise<string | null>} dependencies.roleOf someone's role in the home
 * @param {(options: object) => Promise<object[]>} dependencies.loadTables the home's tables, which are personal (D-145)
 */
export function createTableGuard({ tableFor, roleOf, loadTables }) {
  const known = new WeakMap();
  const chats = new WeakMap();
  const authors = new WeakMap();
  // The personal table a script's run (its `ctx.author`) first read records of, by run: its label.
  const personalReads = new WeakMap();

  /**
   * Who a ctx is: `{ visitor: true }`, or `{ person, role }` (a job's ctx names its person as `person`, null when they
   * left the home); read once a ctx, so a call costs one role lookup however many tables it reaches.
   */
  function whoOf(ctx) {
    if (ctx.visitor || isFenced(ctx)) return Promise.resolve({ visitor: true });
    if (!known.has(ctx)) {
      const person = actingPerson(ctx);
      // Asked once an operation (operationMemo.js), however many ctx copies its calls make.
      const role = person ? remembered(ctx.memo, `role:${homeIdOf(ctx.options)}:${person}`, () => roleOf(person, ctx.options)) : Promise.resolve(null);
      known.set(ctx, role.then((found) => ({ person, role: found })));
    }
    return known.get(ctx);
  }

  /**
   * Whether a call made for a chat (`ctx.chatReaders`, which answers everyone who can open it) may reach a table: always
   * without a chat, else only when every one of them may read it (readableByAll). Who they are is asked once a call
   * however many ctx copies carry it, and only for a private table.
   */
  async function chatReads(ctx, table) {
    const readers = ctx.chatReaders;
    if (typeof readers !== "function" || accessOf(table).read === "everyone") return true;
    if (!chats.has(readers)) chats.set(readers, Promise.resolve(readers()));
    return readableByAll(table, await chats.get(readers));
  }

  /**
   * Whether a script's run (`ctx.author`, which answers who made the script live, `{ person, role }`, or null for the
   * home's own: a ready-made app as its template has it) may `mode` a table: always for any other call, or a table open
   * to everyone; else only when that person may too. Asked once a run, however many ctx copies carry it, and only for a
   * private table.
   */
  async function authorReaches(ctx, table, mode) {
    const author = ctx.author;
    if (typeof author !== "function" || allows(table, { person: null }, mode)) return true;
    const who = await authorOf(author);
    return who === null || allows(table, who, mode);
  }

  /** A run's author (`ctx.author`), asked once a run however many ctx copies carry it. */
  function authorOf(author) {
    if (!authors.has(author)) authors.set(author, Promise.resolve().then(author));
    return authors.get(author);
  }

  /** A script's run reading a personal table's records (mineWhere, reaches) is kept for the run (notAfterPersonal). */
  function notePersonalRead(ctx, table) {
    if (typeof ctx.author === "function" && !personalReads.has(ctx.author)) personalReads.set(ctx.author, table.label);
  }

  /**
   * The label of the personal table a member's script read records of in its run (D-145, amended 2026-12-23), which then
   * holds it back from shared tables and from sending out; null before any such read, for an owner's, an admin's or the
   * home's own script, and for any other call.
   */
  async function personalHeld(ctx) {
    const author = ctx.author;
    if (typeof author !== "function" || !personalReads.has(author)) return null;
    const who = await authorOf(author);
    return who === null || isManagerRole(who.role) ? null : personalReads.get(author);
  }

  /** Whether a script's run may change `table`: always a personal one; a shared one unless personalHeld holds it back. */
  const sharedWriteAllowed = async (ctx, table) => Boolean(ownerFieldOf(table)) || !(await personalHeld(ctx));

  /**
   * Refuses (403) a script's host call that would send what it read out of the home or to someone else (`what`: what it
   * may not do, as a sentence's verb phrase) once personalHeld holds it back (D-145, amended 2026-12-23).
   * @param {object} ctx
   * @param {string} what
   */
  async function refuseSendingOut(ctx, what) {
    const personal = await personalHeld(ctx);
    if (personal) throw notSentOut(personal, what);
  }

  /**
   * A table of the call's home, as tableFor answers it, refused (403) to someone who may not read it, or change it
   * (`forWrite`), and in a chat whose every reader may not read it (what a change answers, the chat reads too).
   */
  async function tableAs(ctx, tableIdOrKey, { forWrite = false } = {}) {
    const found = await tableFor(tableIdOrKey, ctx.options, { forWrite });
    if (ownerFieldOf(found.table) && (ctx.visitor || isFenced(ctx))) {
      throw new GateError(403, `${found.table.label} is each person's own: a public app's visitors can't reach it.`, {
        code: "apps_personal_visitor",
        params: { table: found.table.label }
      });
    }
    const mode = forWrite ? "change" : "read";
    const who = await whoOf(ctx);
    if (who.visitor && !allows(found.table, who, mode)) {
      const access = accessOf(found.table);
      const changers = levelWords(access.change, access.people);
      const words = access.read === "everyone"
        ? `${found.table.label}'s records are changed only by ${changers}: a public app's visitors can't change them.`
        : `${found.table.label} is private: a public app's visitors can't reach it.`;
      throw new GateError(403, words, { code: "apps_table_private", params: { table: found.table.label } });
    }
    if (!allows(found.table, who, mode)) {
      const access = accessOf(found.table);
      const level = forWrite ? access.change : access.read;
      throw new GateError(403, `${found.table.label} is private: only ${levelWords(level, access.people)} can ${forWrite ? "change" : "see"} its records.`, {
        code: "apps_table_private",
        params: { table: found.table.label }
      });
    }
    if (!(await chatReads(ctx, found.table))) throw notForThisChat(found.table);
    if (!(await authorReaches(ctx, found.table, mode))) throw notForItsAuthor(found.table, mode, Boolean((await authorOf(ctx.author))?.saved));
    if (forWrite && !(await sharedWriteAllowed(ctx, found.table))) throw notAfterPersonal(found.table, personalReads.get(ctx.author));
    return found;
  }

  /**
   * Whether a ctx may `mode` ("read" or "change") a table's records, in its chat when it has one: for what links show,
   * related records, roll-ups, Activity and lists of tables; by a script, only as its author may too.
   */
  const can = async (ctx, table, mode) =>
    allows(table, await whoOf(ctx), mode) && (await chatReads(ctx, table)) && (await authorReaches(ctx, table, mode));
  const canRead = (ctx, table) => can(ctx, table, "read");

  /**
   * The fields of `table` whose values a ctx may not have: its roll-ups over a table the ctx may not read, and the
   * calculated fields worked out from them. A total of what they can't see is theirs neither.
   */
  async function hiddenFields(ctx, table, tables) {
    const rollups = [];
    for (const field of table.fields.filter(isRollup)) {
      if (!(await canRead(ctx, tables.find((entry) => entry.id === field.options.rollup.from)))) rollups.push(field);
    }
    return [...new Set([...rollups, ...rollups.flatMap((field) => calculatedUsing(table, field.id))])];
  }

  /** Records' hidden fields (hiddenFields), emptied. */
  async function hideRollups(ctx, table, tables, records) {
    const hidden = await hiddenFields(ctx, table, tables);
    for (const record of hidden.length ? records : []) for (const field of hidden) record[field.id] = null;
    return records;
  }

  /**
   * Refuses a read that filters, sorts, groups or totals by a field whose values the ctx may not have (hiddenFields):
   * its answer would tell them, as `pay > 500000` tells a pay they can't see. `fieldIds` are the read's fields.
   */
  async function refuseHidden(ctx, table, tables, fieldIds) {
    const asked = new Set(fieldIds.filter(Boolean));
    if (!asked.size) return;
    const field = (await hiddenFields(ctx, table, tables)).find((entry) => asked.has(entry.id));
    if (!field) return;
    throw new GateError(403, `${field.label} adds up records you can't see, so ${table.label} can't be filtered, sorted or totalled by it.`, {
      code: "apps_table_private",
      params: { table: table.label, field: field.label }
    });
  }

  // Personal tables (D-145): each person reaches only their own records. A job's run works for everyone (`everyone`, which
  // only the scripts' runner sets): it reads every person's and names whose each record it adds is. A job's `everyone` is
  // the tables its code names (jobReach.js `reachOf`, keys and ids): elsewhere it reaches only its person's (D-145,
  // amended 2026-12-23). `true` (a watch's reader, a webhook's call) is every table.
  const forEveryone = (ctx, table) =>
    ctx.everyone === true || (ctx.everyone instanceof Set && (ctx.everyone.has(table.key) || ctx.everyone.has(String(table.id))));

  /** A personal table's records the ctx reaches, as a `where`: the acting person's; null for a shared table or a job's run. */
  async function mineWhere(ctx, table) {
    const owner = ownerFieldOf(table);
    if (!owner || forEveryone(ctx, table)) return null;
    notePersonalRead(ctx, table);
    const { person } = await whoOf(ctx);
    if (!person) return NO_RECORDS;
    return { plan: { kind: "compare", op: "=", field: { name: owner.id, lower: false }, value: JSON.stringify(person) }, variables: {}, values: {} };
  }

  /** Whether a stored row of a personal table is one the ctx reaches (any row of a shared table, or for a job). */
  async function reaches(ctx, table, row) {
    const owner = ownerFieldOf(table);
    if (!owner || forEveryone(ctx, table)) return true;
    notePersonalRead(ctx, table);
    const { person } = await whoOf(ctx);
    return Boolean(person) && String(row?.[owner.id] ?? "") === person;
  }

  /**
   * Whose a new record of a personal table is: the acting person's, whatever was sent; a job names it (`given`, a person of
   * the home, checked as every person field is), or is refused.
   */
  async function ownerOfNew(ctx, table, given) {
    if (forEveryone(ctx, table)) {
      if (!given) {
        throw new GateError(400, `A job adding to ${table.label} names whose record it is (${ownerFieldOf(table).key}).`, {
          code: "apps_personal_owner_missing",
          params: { table: table.label }
        });
      }
      return String(given);
    }
    const { person } = await whoOf(ctx);
    if (!person) {
      throw new GateError(403, `${table.label} is each person's own: only someone of this home adds to it.`, { code: "apps_personal_nobody", params: { table: table.label } });
    }
    return person;
  }

  /** The records of a table a ctx reaches through a link, a label or a group's name: a visitor's rows, a person's own. */
  const reach = async (ctx, table) => bothWhere(linkedRows(ctx, table), await mineWhere(ctx, table));

  /** A new record's input with whose it is set here, for a personal table; anything sent for it is dropped. */
  async function owned(ctx, table, input) {
    const owner = ownerFieldOf(table);
    if (!owner) return input;
    const given = input?.[owner.id] ?? input?.[owner.key] ?? null;
    const rest = Object.fromEntries(Object.entries(input || {}).filter(([name]) => name !== owner.id && name !== owner.key));
    return { ...rest, [owner.id]: await ownerOfNew(ctx, table, given) };
  }

  /**
   * A change's values for a personal table: whose a record is never changes (the same value sent back is no change, and
   * is left out). Values by field id.
   */
  function keepOwner(table, values, before) {
    const owner = ownerFieldOf(table);
    if (!owner || !Object.hasOwn(values, owner.id)) return values;
    if (String(values[owner.id] ?? "") !== String(before[owner.id] ?? "")) {
      throw new GateError(400, `Whose a ${table.label} record is never changes.`, { code: "apps_personal_owner_fixed", params: { table: table.label } });
    }
    return Object.fromEntries(Object.entries(values).filter(([fieldId]) => fieldId !== owner.id));
  }

  /**
   * Activity entries with a personal table's values shown only to who made the change, and a private table's (D-138) only
   * to whom may read it: others see what, never what it held.
   */
  async function maskActivity(ctx, entries) {
    const tables = await loadTables(ctx.options);
    const who = await whoOf(ctx);
    const personal = new Set(tables.filter((table) => ownerFieldOf(table)).map((table) => table.id));
    const readable = await Promise.all(tables.map((table) => canRead(ctx, table)));
    const unreadable = new Set(tables.filter((_table, index) => !readable[index]).map((table) => table.id));
    if (!entries.some((entry) => personal.has(entry.tableId) || unreadable.has(entry.tableId))) return entries;
    const hidden = (entry) =>
      unreadable.has(entry.tableId) || (personal.has(entry.tableId) && String(entry.actor?.id ?? "") !== String(who.person ?? ""));
    return entries.map((entry) => (hidden(entry) ? { ...entry, changes: null } : entry));
  }

  return Object.freeze({
    reach,
    owned,
    keepOwner,
    maskActivity,
    mineWhere,
    reaches,
    ownerOfNew,
    whoOf,
    tableAs,
    refuseSendingOut,
    can,
    canRead,
    hideRollups,
    refuseHidden
  });
}
