import { CALENDAR_PROVIDERS, LINKED, createCalendarSync } from "./calendarSync.js";
import { homeIdOf } from "./callOptions.js";
import { scriptRecord, whereFor } from "./scriptChecks.js";
import { layerTableOf } from "./tableCatalog.js";
import { GateError } from "./validate.js";
import { isFenced } from "./visitorAccess.js";

// Write-through (D-253): a change to an event of a linked Google or Outlook calendar, from anywhere (a form, the Data
// tab, a bot's record tools, an app's script, an import), goes to its calendar first, through the calendar layer, and
// is made here only once that calendar took it. So an app needs no calendar code: it changes its records, and the layer
// keeps them in step. The data gate is wrapped, its own checks unchanged: a call's events are found linked or not in one
// read of their links and one of their calendars; each linked one's title, times and notes go through the layer's
// changeEvent, a cancellation or a removal through its removeEvent, as the person who linked the calendar (everything
// linked is the home's, so any member's change is made); the rest of the call goes to the gate as it came. A refusal,
// or a change waiting for the person's yes, changes nothing and says why. A bot's or a script's change waits for the
// yes its person's approval rules ask for; a person's own is theirs to make. No transaction is held across a provider.

/** The fields of an event the calendar layer changes in its calendar: title, times and notes; status cancels it. */
const CHANGED_THERE = Object.freeze(["title", "starts", "ends", "notes"]);
const READ_MOST = 100;
/** Whether a home's apps use the calendar layer's tables: without them, no event is linked. */
const usesLayer = (tables) => ["calendar_events", "calendars"].every((key) => tables.some((table) => !table.obsolete && table.key === key));
/** Whether its calendars can take new events (a field the catalog added later, D-253; an app's update brings it). */
const takesNewEvents = (tables) => tables.some((table) => !table.obsolete && table.key === "calendars" && table.fields.some((field) => field.key === "new_events"));

/**
 * @param {object} gate the data gate (dataGate.js), wrapped
 * @param {object} dependencies
 * @param {{ loadTables: Function }} dependencies.registry the home's tables
 * @param {() => { run: Function }} dependencies.connected the bots' connected apps, read at call time
 * @param {(reason: string) => { forWorkspace: Function }} dependencies.systemContext
 */
export function withLayerWrites(gate, { registry, connected, systemContext }) {
  /** The home's table by id or key, and the home's tables. */
  async function tableOf(ctx, idOrKey) {
    const tables = await registry.loadTables(ctx.options);
    return { tables, table: tables.find((entry) => !entry.obsolete && (String(entry.id) === String(idOrKey) || entry.key === idOrKey)) };
  }

  /** The home's records as the layer reads and writes them (its record calls, as a script's records give them). */
  function recordsOf(ctx, tables) {
    const layer = { ...ctx, layer: true };
    const table = (key) => tables.find((entry) => !entry.obsolete && entry.key === key);
    return async (operation, key, ...args) => {
      const shaped = (record) => scriptRecord(table(key), record);
      if (operation === "get") return gate.get(layer, key, String(args[0])).then(shaped, () => null);
      if (operation === "create") return shaped(await gate.create(layer, key, args[0]));
      if (operation === "update") return shaped(await gate.update(layer, key, String(args[0]), args[1]));
      const { where, params, limit = READ_MOST } = args[0] || {};
      const page = { size: Math.min(limit, READ_MOST) };
      const { records } = await gate.read(layer, key, { where: whereFor(table(key), where, params), page });
      return records.map(shaped);
    };
  }

  /**
   * A provider's call for a calendar, as the person who linked it (or, for one linked before that was kept, the person
   * changing it).
   */
  function askFor(ctx) {
    return async (calendar, action, input) => {
      const actorId = String(calendar.linked_by || (ctx.actor?.type === "person" ? ctx.actor.id : ""));
      if (!actorId) return { error: "no one is kept as the person who linked this calendar: link it again on the Calendars screen" };
      const call = { context: systemContext("the calendar layer changes a linked calendar as the person who linked it").forWorkspace(homeIdOf(ctx.options), { actorId }) };
      // A person's own change is theirs to make; a bot's or a script's waits for the yes its approval rules ask for.
      const asked = ctx.actor?.type === "person" ? { personAsked: true } : {};
      try {
        return await connected().run(call, { app: CALENDAR_PROVIDERS[calendar.provider], action, input: { ...input, ...asked }, account: calendar.account || "" }, "button", { made: [], waiting: [] });
      } catch (error) {
        return { error: String(error?.message || error) };
      }
    };
  }

  /** The linked events among `ids`: a Map of event id → its link, in one read of links and one of calendars. */
  async function linkedEvents(ctx, tables, ids) {
    if (!usesLayer(tables)) return new Map();
    const rec = recordsOf(ctx, tables);
    const links = [];
    for (let start = 0; start < ids.length; start += READ_MOST) {
      links.push(...await rec("list", "calendar_events", { where: "=event in params.ids", params: { ids: ids.slice(start, start + READ_MOST) } }));
    }
    const kept = links.filter((link) => link.external_id && link.calendar);
    const calendarIds = [...new Set(kept.map((link) => String(link.calendar)))];
    const calendars = calendarIds.length ? await rec("list", "calendars", { where: "=id in params.ids", params: { ids: calendarIds } }) : [];
    const linked = new Set(calendars.filter((calendar) => LINKED.includes(calendar.provider)).map((calendar) => String(calendar.id)));
    return new Map(kept.filter((link) => linked.has(String(link.calendar))).map((link) => [String(link.event), link]));
  }

  /** A change's values by field key, whether it came by key or by field id. */
  const byKey = (table, input) => Object.fromEntries(Object.entries(input || {}).map(([name, value]) => [
    table.fields.find((field) => field.id === name)?.key ?? name,
    value
  ]));

  /** Refused, or waiting for a yes: nothing changed, in the layer's words. */
  function stopped(answer) {
    const code = answer.waiting ? "apps_layer_waiting" : "apps_layer_refused";
    throw new GateError(answer.waiting ? 409 : 422, answer.notify, { code });
  }

  /**
   * The events among `changes` ({ id, input }) whose kept fields change, sent through the layer; answers each change's
   * input without what the layer made (null when nothing is left for the gate).
   */
  async function sendEvents(ctx, tables, table, changes) {
    const kept = layerTableOf(table.key);
    const touching = changes.filter(({ input }) => kept.managed.some((key) => Object.hasOwn(byKey(table, input), key)));
    const linked = touching.length ? await linkedEvents(ctx, tables, touching.map((change) => String(change.id))) : new Map();
    if (!linked.size) return changes.map(({ input }) => input);
    const layer = createCalendarSync({ rec: recordsOf(ctx, tables), ask: askFor(ctx), notices: null });
    const left = [];
    for (const { id, input } of changes) {
      if (!linked.has(String(id))) {
        left.push(input);
        continue;
      }
      const values = byKey(table, input);
      if (values.status === "Cancelled") {
        const answer = await layer.removeEvent(String(id));
        if (!answer.removed) stopped(answer);
      } else if (Object.hasOwn(values, "status")) {
        throw new GateError(409, "This event is in its own calendar: cancel it there, or remove it here, and both change.", { code: "apps_layer_locked" });
      }
      const there = Object.fromEntries(CHANGED_THERE.filter((key) => Object.hasOwn(values, key)).map((key) => [key, values[key]]));
      if (Object.keys(there).length && values.status !== "Cancelled") {
        const answer = await layer.changeEvent(String(id), there);
        if (!answer.changed) stopped(answer);
      }
      const rest = Object.fromEntries(Object.entries(values).filter(([key]) => !kept.managed.includes(key)));
      left.push(Object.keys(rest).length ? rest : null);
    }
    return left;
  }

  // A visitor reaches only their own records, which no calendar keeps.
  const isEvents = (ctx, table) => !ctx.layer && !isFenced(ctx) && table && layerTableOf(table.key)?.layer === "calendars";

  async function update(ctx, tableIdOrKey, id, input, options) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    if (!isEvents(ctx, table)) return gate.update(ctx, tableIdOrKey, id, input, options);
    const [left] = await sendEvents(ctx, tables, table, [{ id, input }]);
    return left ? gate.update(ctx, tableIdOrKey, id, left, options) : gate.get(ctx, tableIdOrKey, id);
  }

  async function updateMany(ctx, tableIdOrKey, changes) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    if (!isEvents(ctx, table) || !Array.isArray(changes)) return gate.updateMany(ctx, tableIdOrKey, changes);
    const left = await sendEvents(ctx, tables, table, changes.map((change) => ({ id: change?.id, input: change?.values })));
    const rest = changes.map((change, index) => ({ id: change.id, values: left[index] })).filter((change) => change.values);
    if (rest.length) await gate.updateMany(ctx, tableIdOrKey, rest);
    const now = await gate.getMany(ctx, tableIdOrKey, changes.map((change) => String(change.id)));
    return changes.map((change) => now.get(String(change.id)));
  }

  /** A linked event put away is removed in its calendar first; it then stands unlinked, and goes as any record does. */
  async function putAway(ctx, tableIdOrKey, ids) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    if (!isEvents(ctx, table)) return;
    await sendEvents(ctx, tables, table, ids.map((id) => ({ id, input: { status: "Cancelled" } })));
  }

  /**
   * A new event, made in the calendar chosen for new events first when there is one (D-253), then here, linked to it;
   * with none, the home's own. A refusal, or a yes still to come, adds nothing.
   */
  async function create(ctx, tableIdOrKey, input, options) {
    const { tables, table } = await tableOf(ctx, tableIdOrKey);
    if (!isEvents(ctx, table) || !usesLayer(tables) || !takesNewEvents(tables)) return gate.create(ctx, tableIdOrKey, input, options);
    const rec = recordsOf(ctx, tables);
    const there = await createCalendarSync({ rec, ask: askFor(ctx), notices: null }).makeThere(byKey(table, input));
    if (there?.notify) stopped(there);
    const record = await gate.create(ctx, tableIdOrKey, input, options);
    if (there) {
      const link = { event: record.id, calendar: there.calendar.id, external_id: there.externalId, version: there.version, all_day: false };
      await rec("create", "calendar_events", link);
    }
    return record;
  }

  async function markObsolete(ctx, tableIdOrKey, id, options) {
    await putAway(ctx, tableIdOrKey, [String(id)]);
    return gate.markObsolete(ctx, tableIdOrKey, id, options);
  }

  async function markObsoleteMany(ctx, tableIdOrKey, ids) {
    if (Array.isArray(ids)) await putAway(ctx, tableIdOrKey, ids.map(String));
    return gate.markObsoleteMany(ctx, tableIdOrKey, ids);
  }

  return Object.freeze({
    ...gate,
    create,
    update,
    updateMany,
    markObsolete,
    markObsoleteMany
  });
}
