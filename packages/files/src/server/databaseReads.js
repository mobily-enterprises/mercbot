import { allows, isPersonal } from "@local/apps/shared";
import { FilesError } from "./fileStore.js";

// Who reads a home's Database files (D-130, amended 2026-12-23): the files records hold, at
// /files/db/tables/<table>/<record>/<field>/<name>, are read only as the apps' data gate lets their reader read the
// record itself. A private table's (D-138) only by whom may read it, a personal table's (D-145) only by its own person,
// and, in a chat, only what everyone who can open it may read (D-112). The file store asks this before it opens, lists
// or copies anything there, and before it gives a sandbox the folder: a sandbox runs whatever a bot's command does, so it
// never holds a table its reader can't read whole (a private table they may not read, and every personal table).
//
// A reader is a function answering the gate's ctx for the person or bot reading (the file routes' caller, a bot's turn),
// or null: someone the call names no person for, who reads only what everyone in the home reads.

/** A table's key as Database files name its folder: a plain name, never one leading elsewhere. */
const PLAIN_TABLE = /^[a-z0-9][a-z0-9_-]{0,63}$/iu;

const gone = () => new FilesError(404, "That file isn't there any more.", { code: "files_file_gone" });

/** A refusal of the gate's, as the file routes answer it: a record or table they can't reach is a file that isn't there. */
function asFilesRefusal(error) {
  const status = error?.statusCode ?? error?.status;
  if (status === 404) return gone();
  if (status === 403) return new FilesError(403, error.message, { code: error.code || "apps_table_private", params: error.params });
  return error;
}

/**
 * @param {object} dependencies
 * @param {{ tableAs: Function, getMany: Function }} dependencies.gate the apps' data gate
 * @param {{ loadTables: (options: object) => Promise<object[]> }} dependencies.registry the apps' tables
 * @param {(reason: string) => { forWorkspace: (id: string) => object }} dependencies.systemContext
 */
export function createDatabaseReads({ gate, registry, systemContext }) {
  /**
   * One reader's reads of a home's Database files, for one call of the file store's (a file, a listing, files named
   * together, a sandbox's folders): the gate's ctx is made once, each table looked up once, and the records of a
   * personal table named together looked up together, so its cost grows with the tables named, never the files.
   * @param {string} homeId
   * @param {(() => Promise<object>) | null} reader
   */
  function readsOf(homeId, reader) {
    let ctx = null;
    // The gate's ctx for `reader`, or for nobody in the home (`person: null`: only what everyone reads).
    const ctxOf = () => (ctx ??= Promise.resolve().then(() => reader?.() ?? {
      options: { context: systemContext("read which of a home's records' files everyone in it may read").forWorkspace(String(homeId)) },
      person: null
    }));
    const tables = new Map();

    /** `key`'s table as the ctx may read it (the gate's tableAs): `{ table }`, or `{ refused }` with the refusal. */
    function tableOf(key) {
      if (!tables.has(key)) {
        tables.set(key, PLAIN_TABLE.test(key)
          ? ctxOf().then((found) => gate.tableAs(found, key)).then(({ table }) => ({ table }), (error) => ({ refused: asFilesRefusal(error) }))
          : Promise.resolve({ refused: gone() }));
      }
      return tables.get(key);
    }

    /**
     * For each of `list` (each the parts of a path under /files/db: ["tables", table, record, …]), null when the reader
     * may read it, else the refusal (FilesError): a table they can't read is the gate's 403, another person's record of a
     * personal table a file that isn't there (404). In order; one gate lookup a table, one a personal table's records.
     * @param {string[][]} list
     * @returns {Promise<Array<Error | null>>}
     */
    async function refusals(list) {
      const named = list.map((parts) => (parts[0] === "tables" && parts.length > 1 ? parts : null));
      const found = await Promise.all(named.map((parts) => parts && tableOf(parts[1])));
      // A shared table's every record is theirs to read once the table is; a personal one's, their own alone (D-145).
      const wanted = new Map();
      named.forEach((parts, index) => {
        if (!parts || parts.length < 3 || found[index].refused || !isPersonal(found[index].table)) return;
        wanted.set(parts[1], (wanted.get(parts[1]) ?? new Set()).add(parts[2]));
      });
      const reached = new Map();
      for (const [key, ids] of wanted) {
        reached.set(key, await gate.getMany(await ctxOf(), key, [...ids]).then(
          (records) => new Set([...records.keys()].map(String)),
          (error) => asFilesRefusal(error)
        ));
      }
      return named.map((parts, index) => {
        if (!parts) return null;
        if (found[index].refused) return found[index].refused;
        const own = reached.get(parts[1]);
        if (!own) return null;
        if (own instanceof Error) return own;
        return own.has(parts[2]) ? null : gone();
      });
    }

    /**
     * The tables whose folders the reader's sandbox must not hold: among the home's live tables and the folders `held`
     * names, each the reader can't read whole (one they may not read, or a personal table), and every folder no live
     * table has, a name no table could have too (databaseMounts can't cover that one, so it mounts no Database files).
     * @param {string[]} held
     */
    async function hidden(held) {
      const live = new Map((await registry.loadTables((await ctxOf()).options)).filter((table) => !table.obsolete).map((table) => [table.key, table]));
      const hiddenKeys = [];
      for (const key of new Set([...held, ...live.keys()])) {
        const table = live.get(key);
        // Who reads it all: everyone in the home, else the reader's own gate (a private table, D-138, in its chat).
        if (!table || isPersonal(table) || (!allows(table, null, "read") && (await tableOf(key)).refused)) hiddenKeys.push(key);
      }
      return hiddenKeys.sort();
    }

    /**
     * Refuses (FilesError) what `parts` names under /files/db when the reader may not read it (refusals). `whole`, for a
     * folder taken as it is (a copy of a table's or all tables' folder), needs every record under it: never a personal
     * table's, nor a folder holding a table they can't read whole.
     * @param {string[]} parts
     * @param {{ whole?: boolean, held?: () => Promise<string[]> }} [how] `held`: the table folders there are, for `whole`
     */
    async function check(parts, { whole = false, held = async () => [] } = {}) {
      if (parts.length && parts[0] !== "tables") return;
      if (parts.length <= 1) {
        if (whole && (await hidden(await held())).length) {
          throw new FilesError(403, "Some of these tables' files aren't everyone's: copy each record's file you need instead.", {
            code: "files_db_not_whole"
          });
        }
        return;
      }
      const [refused] = await refusals([parts]);
      if (refused) throw refused;
      const { table } = await tableOf(parts[1]);
      if (whole && parts.length === 2 && isPersonal(table)) {
        throw new FilesError(403, `${table.label} is each person's own: copy your own record's file instead.`, {
          code: "files_db_not_whole",
          params: { table: table.label }
        });
      }
    }

    return Object.freeze({ check, refusals, hidden });
  }

  return Object.freeze({ readsOf });
}
