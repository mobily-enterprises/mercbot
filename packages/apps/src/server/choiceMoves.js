import { STAMPED_TYPES } from "../shared/choiceMoves.js";
import { homeNow, homeToday, movesFrom, roleWords } from "../shared/index.js";
import { GateError } from "./validate.js";

// The data gate's keeper of choice fields' moves (D-334, shared/choiceMoves.js): every new record and every change, made
// by a form, an import, a bot, a button or a script, goes from its choice's value only where the field's moves let it,
// by whom they let, and stamps the date (or date and time) the field names when it reaches a value. It runs after the
// table's rules on saving, so a value a rule sets is kept to them too.

/**
 * The table's rules on saving with its choice fields' moves kept after them: `ruled` and `ruledEach` take and answer
 * what the gate's `beforeSave` and `beforeSaveEach` do, for a new record ("create") and a change ("update").
 * @param {object} dependencies
 * @param {(ctx: object) => Promise<{ person?: string | null, role?: string | null, visitor?: boolean }>} dependencies.whoOf
 *   who a gate ctx is (tableGuard.js), whose role a move kept to some roles asks
 * @param {Function} dependencies.beforeSave the gate's
 * @param {Function} dependencies.beforeSaveEach the gate's
 */
export function createChoiceMoves({ whoOf, beforeSave, beforeSaveEach }) {
  /**
   * The values a save writes (`values`, a new record's when `previous` is null, else a change to `previous`, by field
   * id) with the stamps the moves reached, but a date the save gives itself; refused (422 apps_move_not_allowed, 403
   * apps_move_role) for a move a choice field's moves don't let it or the ctx make. The same `values` when they set no
   * stamp.
   */
  async function held(ctx, table, values, previous) {
    let out = values;
    for (const field of table.fields.filter((entry) => entry.type === "choice" && !entry.obsolete && entry.options?.moves)) {
      if (previous && !Object.hasOwn(values, field.id)) continue;
      const from = previous ? String(previous[field.id] ?? "") : "";
      const to = String(values[field.id] ?? "");
      if (from === to) continue;
      const { moves } = field.options;
      const allowed = movesFrom(moves, from);
      // Where a record starts is any value unless its moves say ("" or "*"); from any other value, only where they go.
      if (from === "" ? allowed && !allowed.includes(to) : !allowed?.includes(to)) throw notAllowed(field, from, to);
      const roles = to ? moves.by?.[to] : null;
      if (Array.isArray(roles) && !roles.includes((await whoOf(ctx)).role)) {
        throw new GateError(403, `Only ${roleWords(roles)} can move ${field.label} to ${to}.`, {
          code: "apps_move_role",
          params: { field: field.label, to, roles }
        });
      }
      const stamped = (entry) => entry.id === moves.stamp?.[to] && !entry.obsolete && STAMPED_TYPES.includes(entry.type);
      const stamp = to ? table.fields.find(stamped) : null;
      // A day the save gives itself, new to the record, is kept (a record typed in as it was): else today, or now.
      const given = stamp && values[stamp.id] !== undefined && values[stamp.id] !== null && values[stamp.id] !== "" &&
        String(values[stamp.id]) !== String(previous?.[stamp.id] ?? "");
      if (stamp && !given) out = { ...out, [stamp.id]: stamp.type === "date" ? homeToday() : homeNow() };
    }
    return out;
  }

  const kept = (ctx, table, action, values, previous) =>
    (action === "create" || action === "update" ? held(ctx, table, values, previous) : values);

  /** beforeSave, then the moves. */
  const ruled = async (ctx, table, action, values, previous, clean) =>
    kept(ctx, table, action, await beforeSave(ctx, table, action, values, previous, clean), previous);

  /** beforeSaveEach, each save's values then held to the moves. */
  async function ruledEach(ctx, table, action, clean) {
    const rules = await beforeSaveEach(ctx, table, action, clean);
    return {
      apply: async (values, previous) => kept(ctx, table, action, await rules.apply(values, previous), previous),
      flush: rules.flush
    };
  }

  return Object.freeze({
    ruled,
    ruledEach
  });
}

/** A move a field's moves don't list, refused in its own words. */
function notAllowed(field, from, to) {
  const message = from === ""
    ? `${field.label} can't start as ${to}.`
    : to === "" ? `${field.label} can't be emptied once it's ${from}.` : `${field.label} can't go from ${from} to ${to}.`;
  return new GateError(422, message, { code: "apps_move_not_allowed", params: { field: field.label, from, to } });
}
