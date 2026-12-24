import { passedOn } from "@jskit-ai/resource-runtime/server";
import { workGate } from "@local/account/work-check";
import { REMIND_MEMBERS, remindLead, remindingFields } from "../shared/reminders.js";
import { valuesIn } from "../shared/multiple.js";
import { accessOf, allows, ownerFieldOf } from "../shared/tableAccess.js";
import { OBSOLETE } from "./anyapi.js";

// Reminders on date-and-time fields (D-334, shared/reminders.js): a field's `remind` option reminds someone a lead
// before its moment, once, with no script of the app's to poll for it. The data gate keeps the index of what is due in
// app_reminders, one row a record and field, in the write's own transaction (`follow`, from every write's roll-ups
// step): made when the field is set to a moment still to come, moved when it changes (and sent again then), gone when
// it's cleared or the record is put away. The apps' background loop, every minute on the servers that run it (D-15),
// claims the unsent ones whose time has come with SKIP LOCKED, marks each sent and sends it as a notice from the home's
// main bot (appSending.js remind), so two servers never send one twice. A practice copy's records (D-71) remind no one.
// A change to a field's reminder holds from each record's next save, as its checks do. A copy built on Mercbot may refuse
// a home's reminders (`mercbot.work-check`, kind "reminder", D-338): a refused one is not sent, and never later.

// The reminders one turn of the loop sends at most; more are left for the next turn, which comes at once.
const SEND_MOST = 50;
// A reminder whose moment is this long past is pruned, sent or not.
const KEPT_PAST_MS = 7 * 86_400_000;
const PRUNE_BATCH = 1000;
const ROW_FIELDS = Object.freeze(["id", "workspaceId", "tableId", "recordId", "fieldId", "at"]);

const timeOf = (value) => (value === null || value === undefined || value === "" ? null : new Date(value).getTime());
const keyOf = (recordId, fieldId) => `${recordId} ${fieldId}`;

/**
 * Where a record's reminder on `field` should be as `record` now is: its moment and when it goes, or null when it reminds
 * no one (no moment, or one already past).
 */
function plannedFor(field, record) {
  const at = timeOf(record[field.id]);
  if (at === null || at <= Date.now()) return null;
  return { at: new Date(at).toISOString(), dueAt: new Date(at - remindLead(field.options.remind.before)).toISOString() };
}

/**
 * The reminders a write's records want, by record and field (null: none): only those whose field it set or changed,
 * or that it put away or brought back. `pairs` are the write's [before, after] records (before null for a new one).
 */
function wantedOf(fields, pairs) {
  const wanted = new Map();
  for (const [before, after] of pairs) {
    const id = after?.id ?? before?.id;
    if (!after || id === undefined || id === null) continue;
    const away = Boolean(after[OBSOLETE]);
    const moved = Boolean(before) && Boolean(before[OBSOLETE]) !== away;
    for (const field of fields) {
      const changed = Object.hasOwn(after, field.id) && (!before || timeOf(before[field.id]) !== timeOf(after[field.id]));
      if (changed || moved) wanted.set(keyOf(String(id), field.id), away ? null : plannedFor(field, after));
    }
  }
  return wanted;
}

/**
 * The gate's part: the reminders' index kept with each write.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appReminders
 */
export function createReminderIndex({ appReminders }) {
  /**
   * `table`'s records just written (`pairs`, as the gate's roll-ups follow them) given their reminders, in `txOptions`'
   * transaction, the write's own: one read of their rows and at most three writes, for one record as for a thousand;
   * none at all for a table with no reminders or a write that changes none of its moments.
   */
  async function follow(ctx, table, pairs, txOptions) {
    const fields = remindingFields(table);
    if (ctx.practice || !fields.length) return;
    const wanted = wantedOf(fields, pairs);
    if (!wanted.size) return;
    const recordIds = [...new Set([...wanted.keys()].map((key) => key.split(" ")[0]))];
    const rows = await appReminders.queryAll({ filters: { tableId: table.id, recordIds } }, txOptions);
    const held = new Map(rows.map((row) => [keyOf(row.recordId, row.fieldId), row]));
    const gone = [];
    const made = [];
    const moved = [];
    for (const [key, plan] of wanted) {
      const row = held.get(key);
      if (!plan) {
        if (row) gone.push(String(row.id));
      } else if (!row) {
        const [recordId, fieldId] = key.split(" ");
        made.push({ tableId: table.id, recordId, fieldId, ...plan, sentAt: null });
      } else if (timeOf(row.dueAt) !== timeOf(plan.dueAt)) {
        moved.push({ id: row.id, ...plan, sentAt: null });
      }
    }
    if (gone.length) await appReminders.deleteWhere({ id: gone }, { ...txOptions, returning: "none" });
    if (made.length) await appReminders.createMany(made, { ...txOptions, returning: "none" });
    if (moved.length) await appReminders.patchMany(moved, { ...txOptions, returning: "none" });
  }

  return Object.freeze({ follow });
}

/**
 * The background loop's part: the due reminders sent.
 * @param {object} dependencies
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.appReminders
 * @param {(reason: string) => object} dependencies.systemContext AppsFeature's
 * @param {{ loadTables: Function }} dependencies.registry the home's tables
 * @param {import("./types.js").Anyapi} dependencies.anyapi the home's records
 * @param {() => { remind: Function }} dependencies.sending the apps' sending (appSending.js), read at call time
 * @param {{ zoneOf: (options: object) => Promise<string> }} dependencies.homeZone the home's time zone, which the
 *   reminder's moment is said in
 * @param {(options: object) => Promise<string[]>} dependencies.managersIn the home's owners and admins (ids), read once a
 *   reminder on a private table, whom it always reaches
 * @param {import("@local/account/work-check").WorkCheck | null} [dependencies.workCheck] a copy's check of the work a
 *   home's apps start by themselves (D-338), asked before each due reminder is sent; none sends every one
 */
export function createReminderSends({ appReminders, systemContext, registry, anyapi, sending, homeZone, managersIn, workCheck = null }) {
  const mayWork = workGate(workCheck);
  const inHome = (workspaceId) => ({ context: systemContext("send a date field's reminder").forWorkspace(String(workspaceId)) });

  /** The next due reminder, claimed with SKIP LOCKED and marked sent in its own transaction; null when none is due. */
  const claimNext = () => appReminders.withTransaction({ context: systemContext("claim the date fields' due reminders") }, async (txOptions) => {
    const [row] = await appReminders.claim({ filters: { due: true }, sort: ["dueAt"], take: 1 }, { ...txOptions, fields: ROW_FIELDS });
    if (row) await appReminders.patchWhere({ id: String(row.id) }, { sentAt: appReminders.raw("now()") }, { ...txOptions, returning: "none" });
    return row ?? null;
  });

  /**
   * One reminder sent, as its field and record are now: none when a copy's check refuses it, the field no longer
   * reminds, the record is put away or its moment has passed. "From <table>: <title>, <field> <moment>", the field's own words first when it has them.
   */
  async function send(row) {
    if (!(await mayWork({ kind: "reminder", workspaceId: row.workspaceId, subjectId: row.id })).ok) return;
    const options = inHome(row.workspaceId);
    const tables = await registry.loadTables(options);
    const table = tables.find((entry) => entry.id === row.tableId && !entry.obsolete);
    const field = remindingFields(table).find((entry) => entry.id === row.fieldId);
    if (!field || timeOf(row.at) <= Date.now()) return;
    const api = await anyapi.instanceFor(String(row.workspaceId), tables);
    const record = await api.resources[table.id].get({ id: String(row.recordId) }, { includeObsolete: true }).catch(() => null);
    if (!record || record[OBSOLETE] || timeOf(record[field.id]) !== timeOf(row.at)) return;
    const { who, text } = field.options.remind;
    // A person field holding several people reminds each of them (D-334).
    const personField = table.fields.find((entry) => entry.id === who);
    const to = who === REMIND_MEMBERS ? REMIND_MEMBERS : valuesIn(personField, record[who]).filter(Boolean).map(String);
    const moment = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: await homeZone.zoneOf(options) });
    const title = table.titleFieldId && record[table.titleFieldId] ? String(record[table.titleFieldId]) : "";
    const detail = [title, `${field.label} ${moment.format(new Date(row.at))}`].filter(Boolean).join(", ");
    await sending().remind(options, { to, text: `From ${table.label}: ${text ? `${text} (${detail})` : detail}`, mayRead: readerOf(table, record, options) });
  }

  /**
   * Who of the home may be told about `record` (D-138, D-145): a reminder says its title and moment, so it reaches only
   * those who may read it, as every other way in does: on a private table its readers, on a personal table its owner
   * alone. Null for a table open to everyone, whose every member reads it. The home's owners and admins, who read every
   * private table, are read once a reminder, however many people it names.
   */
  function readerOf(table, record, options) {
    const owner = ownerFieldOf(table);
    const open = accessOf(table).read === "everyone";
    if (open && !owner) return null;
    const ownerId = owner ? String(record[owner.id] ?? "") : null;
    let managers = null;
    return async (person) => {
      if (owner && person !== ownerId) return false;
      if (open) return true;
      managers ??= managersIn(options).then((ids) => new Set(ids.map(String)));
      return (await managers).has(person) || allows(table, { person, role: null }, "read");
    };
  }

  /**
   * The due reminders, each claimed and sent, at most SEND_MOST a turn; one that fails is said in the log and not sent
   * again (sent once at most). Answers whether more may be due.
   */
  async function runDue() {
    for (let sent = 0; sent < SEND_MOST; sent += 1) {
      const row = await claimNext();
      if (!row) return false;
      try {
        await send(row);
      } catch (error) {
        console.warn("A date field's reminder couldn't be sent; it isn't tried again.", error);
      }
    }
    return true;
  }

  /** The reminders whose moment is over KEPT_PAST_MS past, in every home, a batch at a time (ix_app_reminders_at). */
  async function prune() {
    const options = { context: systemContext("prune the date fields' past reminders") };
    const before = new Date(Date.now() - KEPT_PAST_MS).toISOString();
    for (;;) {
      const old = await appReminders.queryAll({ filters: { atBefore: before }, fields: ["id"], take: PRUNE_BATCH }, passedOn(options));
      if (old.length) await appReminders.deleteWhere({ id: old.map((row) => String(row.id)) }, { ...passedOn(options), returning: "none" });
      if (old.length < PRUNE_BATCH) return;
    }
  }

  return Object.freeze({
    runDue,
    prune
  });
}
