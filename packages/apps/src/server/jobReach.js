import { ownerFieldOf } from "../shared/tableAccess.js";
import { RegistryError } from "./registry.js";

// A job works for everyone on a personal table (D-145): it reads every person's records and names whose each new one is.
// So a job that reaches one is published, or changed, only by the home's owners and admins (D-145, amended 2026-12-23):
// a member could otherwise copy everyone's records into a table everyone reads. Which tables a job reaches is read from
// its code: the table keys it writes as plain quoted words, and the table it watches. At run time a job works for
// everyone only on those (`reachOf`): one whose code builds a table's key some other way reaches only its person's
// records there, so no key hidden from the publish check reaches everyone's.

const QUOTED = /(["'`])([A-Za-z_][A-Za-z0-9_]*)\1/gu;

/** The words a script's code writes in quotes, each a table key it may name. */
const quotedWords = (code) => new Set([...String(code ?? "").matchAll(QUOTED)].map((match) => match[2]));

/**
 * What a job's run works for everyone on (tableGuard's `everyone`): the keys its code quotes and the table it watches
 * (an id). Any other personal table it reaches only as its person.
 * @param {{ code: string, settings?: { watch?: { table?: string } } | null }} row
 * @returns {Set<string>}
 */
export function reachOf(row) {
  const reach = quotedWords(row.code);
  const watched = row.settings?.watch?.table;
  if (watched) reach.add(String(watched));
  return reach;
}

/**
 * The personal tables (by label) a job's script reaches for everyone, by `reachOf`. Not a job: none.
 * @param {{ kind: string, code: string, settings?: object | null }} script
 * @param {object[]} tables the home's
 */
export function personalReached(script, tables) {
  if (script?.kind !== "job") return [];
  const reach = reachOf(script);
  return tables
    .filter((table) => !table.obsolete && ownerFieldOf(table) && (reach.has(table.key) || reach.has(String(table.id))))
    .map((table) => table.label ?? table.key);
}

const sameJob = (a, b) => Boolean(a && b) && a.code === b.code && JSON.stringify(a.settings ?? null) === JSON.stringify(b.settings ?? null);

/**
 * Refuses a member (`canManage` false) a new or changed job that reaches a personal table for everyone: publishing a
 * draft (`going`: its scripts as the draft has them) or restoring a version (its scripts), against the app's live
 * scripts (`live`). A job as it already runs, or an app not yet changed from its ready-made template (D-141: any change
 * not from the template makes it a fork), passes.
 * @param {{ templateKey?: string | null, forkedAt?: string | null }} app
 * @param {object[]} going
 * @param {object[]} live
 * @param {object[]} tables the home's
 * @param {boolean} canManage
 */
export function checkJobReach(app, going, live, tables, canManage) {
  if (canManage || (app.templateKey && !app.forkedAt)) return;
  const liveOf = new Map(live.map((row) => [row.key, row]));
  const reached = going
    .filter((script) => script.kind === "job" && !script.removed && !sameJob(script, liveOf.get(script.key)))
    .flatMap((script) => personalReached(script, tables));
  if (!reached.length) return;
  const wanted = [...new Set(reached)].join(", ");
  throw new RegistryError(403, `Only the home's owners and admins can publish a job that works on everyone's records of a table that is each person's own: ${wanted}.`, {
    code: "apps_job_personal",
    params: { tables: wanted }
  });
}
