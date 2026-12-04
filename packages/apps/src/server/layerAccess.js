import { scriptRecord, whereFor } from "./scriptChecks.js";

// How the platform's layer work (layerWrites.js, layerSchedule.js) reaches a home (D-253, D-254): its records as the
// layer (`ctx.layer`, which the layers' locks let through, D-252), shaped as a script's records are, which the layers
// read and write; and a provider, through the bots' connected apps, as a person of the home.

const READ_MOST = 100;

/** The many-record writes a layer makes a page at a time (contactsSync.js), as a script's records make them. */
const MANY = Object.freeze(["createMany", "updateMany", "markObsoleteMany"]);

/**
 * The home's records as the layer reads and writes them: (operation, tableKey, ...args) for get, list (a page of at most
 * a hundred, `page` the one asked), create, update, and createMany, updateMany and markObsoleteMany for a page of them
 * together; any other is refused, never taken for a read.
 * @param {object} gate the data gate, unwrapped
 * @param {object} ctx the caller's
 * @param {object[]} tables the home's
 */
export function layerRecords(gate, ctx, tables) {
  const layer = { ...ctx, layer: true };
  const table = (key) => tables.find((entry) => !entry.obsolete && entry.key === key);
  return async (operation, key, ...args) => {
    const shaped = (record) => scriptRecord(table(key), record);
    if (operation === "get") return gate.get(layer, key, String(args[0])).then(shaped, () => null);
    if (operation === "create") return shaped(await gate.create(layer, key, args[0]));
    if (operation === "update") return shaped(await gate.update(layer, key, String(args[0]), args[1]));
    if (operation === "markObsoleteMany") return gate.markObsoleteMany(layer, key, args[0].map(String));
    if (MANY.includes(operation)) return (await gate[operation](layer, key, args[0])).map(shaped);
    if (operation !== "list") throw new Error(`the layer's records have no ${operation}`);
    const { where, params, limit = READ_MOST, page = 1 } = args[0] || {};
    const asked = { size: Math.min(limit, READ_MOST), number: Number(page) || 1 };
    const { records } = await gate.read(layer, key, { where: whereFor(table(key), where, params), page: asked });
    return records.map(shaped);
  };
}

/**
 * A provider's call for a calendar or an address book (`owner`: its provider and account), as the person `actorOf(owner)`
 * of the home, through the bots' connected apps; a refusal comes as `{ error }`. `personAsked`: the change is that
 * person's own; otherwise it waits for the yes their approval rules ask for.
 * @param {{ connected: () => { run: Function }, systemContext: Function }} parts
 * @param {{ workspaceId: string, actorOf: (owner: object) => string, providers: Record<string, string>, personAsked?: boolean,
 *   missing: string }} how `missing`: the words when no one is kept to act as
 */
export function layerAsk({ connected, systemContext }, { workspaceId, actorOf, providers, personAsked = false, missing }) {
  return async (owner, action, input) => {
    const actorId = String(actorOf(owner) || "");
    if (!actorId) return { error: missing };
    const call = { context: systemContext("a layer keeps a linked calendar or address book as the person who linked it").forWorkspace(workspaceId, { actorId }) };
    const request = { app: providers[owner.provider], action, input: { ...input, ...(personAsked ? { personAsked: true } : {}) }, account: owner.account || "" };
    try {
      return await connected().run(call, request, "button", { made: [], waiting: [] });
    } catch (error) {
      return { error: String(error?.message || error) };
    }
  };
}
