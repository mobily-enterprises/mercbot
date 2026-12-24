import { scriptRecord, whereFor } from "./scriptChecks.js";
import { hostWords, refused } from "./hostRefusal.js";

// How the platform's layer work (layerWrites.js, layerSchedule.js) reaches a home (D-253, D-254): its records as the
// layer (`ctx.layer`, which the layers' locks let through, D-252), shaped as a script's records are, which the layers
// read and write; and a provider, through the bots' connected apps, as a person of the home.

const READ_MOST = 100;

/** The many-record writes a layer makes a page at a time (contactsSync.js), as a script's records make them. */
const MANY = Object.freeze(["createMany", "updateMany", "markObsoleteMany"]);

/**
 * Work whose record writes through `ctx` commit together or not at all (a sync's page, D-246): in `ctx`'s transaction
 * when it has one (a script run's, D-140), else in one of the gate's own, which `ctx`'s reads and writes join while the
 * work lasts. The work asks no provider: only the home's records wait on it.
 * @param {{ withTransaction: Function }} gate the data gate
 * @param {object} ctx a ctx the work's records read and write as
 * @param {() => Promise<any>} work
 */
export function inOneTransaction(gate, ctx, work) {
  if (ctx.txOptions) return work();
  return gate.withTransaction(ctx, async (txOptions) => {
    ctx.txOptions = txOptions;
    try {
      return await work();
    } finally {
      delete ctx.txOptions;
    }
  });
}

/**
 * The home's records as the layer reads and writes them: (operation, tableKey, ...args) for get (its options `{ lock }`),
 * list (a page of at most a hundred, `page` the one asked), create, update, and createMany, updateMany and
 * markObsoleteMany for a page of them together; any other is refused, never taken for a read. Its `together(work)` runs
 * work whose writes commit together (inOneTransaction).
 * @param {object} gate the data gate, unwrapped
 * @param {object} ctx the caller's
 * @param {object[]} tables the home's
 */
export function layerRecords(gate, ctx, tables) {
  const layer = { ...ctx, layer: true };
  const table = (key) => tables.find((entry) => !entry.obsolete && entry.key === key);
  const rec = async (operation, key, ...args) => {
    const shaped = (record) => scriptRecord(table(key), record);
    // `{ lock: true }` reads it under its row lock until together's transaction ends; outside one, a plain read.
    if (operation === "get") return gate.get(layer, key, String(args[0]), { lock: Boolean(args[1]?.lock && layer.txOptions) }).then(shaped, () => null);
    if (operation === "create") return shaped(await gate.create(layer, key, args[0]));
    if (operation === "update") return shaped(await gate.update(layer, key, String(args[0]), args[1]));
    if (operation === "markObsoleteMany") return gate.markObsoleteMany(layer, key, args[0].map(String));
    if (MANY.includes(operation)) return (await gate[operation](layer, key, args[0])).map(shaped);
    if (operation !== "list") throw refused(`the layer's records have no ${operation}`);
    const { where, params, limit = READ_MOST, page = 1 } = args[0] || {};
    const asked = { size: Math.min(limit, READ_MOST), number: Number(page) || 1 };
    const { records } = await gate.read(layer, key, { where: whereFor(table(key), where, params), page: asked });
    return records.map(shaped);
  };
  return Object.assign(rec, { together: (work) => inOneTransaction(gate, layer, work) });
}

/**
 * A provider's call for a calendar or an address book (`owner`: its provider and account), as the person `actorOf(owner)`
 * of the home, through the bots' connected apps; a refusal comes as `{ error, code }`, its code when it has one, as a
 * script's calendars and address books answer it (scriptCalendars.js). `personAsked`: the change is that person's own;
 * otherwise it waits for the yes their approval rules ask for. `writer`: who made the change, when that isn't the person
 * acted as (a write-through, as the person who linked it): an account its connector keeps for themselves takes a send or
 * change only for them (the bots' connectedApps.js), so anyone else's is refused in words naming the connector.
 * @param {{ connected: () => { run: Function }, systemContext: Function }} parts
 * @param {{ workspaceId: string, actorOf: (owner: object) => string, providers: Record<string, string>, personAsked?: boolean,
 *   missing: string, writer?: string }} how `missing`: the words when no one is kept to act as
 */
export function layerAsk({ connected, systemContext }, { workspaceId, actorOf, providers, personAsked = false, missing, writer }) {
  return async (owner, action, input) => {
    const actorId = String(actorOf(owner) || "");
    if (!actorId) return { error: missing };
    const call = { context: systemContext("a layer keeps a linked calendar or address book as the person who linked it").forWorkspace(workspaceId, { actorId }) };
    const request = {
      app: providers[owner.provider], action, input: { ...input, personAsked }, account: owner.account || "", ...(writer === undefined ? {} : { writer })
    };
    try {
      return await connected().run(call, request, "button", { made: [], waiting: [] });
    } catch (error) {
      return { error: hostWords("layers", action, error), ...(error?.code ? { code: String(error.code) } : {}) };
    }
  };
}
