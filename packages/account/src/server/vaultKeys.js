import { randomBytes } from "node:crypto";
import { passedOn, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { AccountError } from "./accountError.js";
import { openVaultSecret, sealForHome, vaultKey } from "./vaultCrypto.js";
import { vaultUnavailable } from "./vaultEntry.js";

// Each home's own Vault key (D-264). A home's hidden Vault values are sealed under its key; the key is stored only locked
// by a key keeper: a copy's own (`mercbot.vault-keeper`) when it has one, else Mercbot's (localKeeper.js, under
// MERCBOT_VAULT_KEY). An unlocked key is kept in this process for a few minutes, so a page of items or a bot's turn asks
// the keeper once, never once per item. Each web server's upkeep moves the keys a keeper no longer in use locked to the
// one in use, and seals again under its home's key every value sealed before home keys, a batch at a time.

/** How long an unlocked home key stays in this process, and how many homes' keys it keeps at most. */
const KEPT_MS = 5 * 60 * 1000;
const KEPT_HOMES = 1000;
/** Rows one upkeep batch moves, and the batches one upkeep runs at most; the next upkeep goes on from there. */
const BATCH = 100;
const BATCHES = 20;

/** The answer while the keeper that locked a home's key can't be asked. */
const keeperMissing = () => new AccountError(503, "The vault's key keeper isn't reachable right now. Try again in a moment.", {
  code: "account_vault_keeper_missing"
});

/** Whether an insert lost to another for the same unique row. */
const lostRace = (error) => error?.code === "23505" || error?.cause?.code === "23505";

/** The search entries the home keys and the items' upkeep use beyond their tables' own fields. */
export const VAULT_HOME_KEY_SEARCH = Object.freeze({
  keeperNot: Object.freeze({
    type: "string",
    applyFilter(query, input, { column }) {
      query.whereNot(column("keeper"), input);
    }
  })
});

/**
 * @param {object} dependencies
 * @param {{ vaultHomeKeys: any, vaultItems: any }} dependencies.resources the account feature's handles
 * @param {import("./types.js").VaultKeeper | null} dependencies.keeper a copy's own keeper, or null
 * @param {import("./types.js").VaultKeeper | null} dependencies.localKeeper Mercbot's own, or null without MERCBOT_VAULT_KEY
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {(reason: string) => any} dependencies.systemContext for the upkeep, which works in every home
 * @param {() => number} [dependencies.now]
 */
export function createVaultKeys({ resources, keeper, localKeeper, env, systemContext, now = Date.now }) {
  const { vaultHomeKeys, vaultItems } = resources;
  const inUse = keeper || localKeeper;
  const envKey = vaultKey(env);
  /** @type {Map<string, { key: Buffer, until: number }>} */
  const kept = new Map();

  /** The keeper that locked a row, or the refusal when it isn't here. */
  function keeperOf(name) {
    if (inUse && name === inUse.name) return inUse;
    if (localKeeper && name === localKeeper.name) return localKeeper;
    throw keeperMissing();
  }

  /** A keeper's own failure, said once in the log without any key, and to people as the keeper being unreachable. */
  async function asked(work, what) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AccountError) throw error;
      console.warn(`The vault's key keeper failed to ${what}: ${error?.message || error}`);
      throw keeperMissing();
    }
  }

  function remember(homeId, key) {
    kept.delete(homeId);
    kept.set(homeId, { key, until: now() + KEPT_MS });
    while (kept.size > KEPT_HOMES) kept.delete(kept.keys().next().value);
    return key;
  }

  /** The home's row, read with the call's options. */
  async function rowOf(options) {
    const [row] = await vaultHomeKeys.queryAll({ fields: ["keeper", "lockedKey"] }, passedOn(options));
    return row || null;
  }

  /**
   * The call's home's own key, made and locked the first time it's needed. Two first saves at once both get the one key
   * that was stored. Without any keeper (no MERCBOT_VAULT_KEY and no copy's), the Vault's 503.
   * @param {object} options the call's options: its home
   * @returns {Promise<Buffer>}
   */
  async function homeKey(options) {
    const homeId = String(resolveWorkspaceScopeValue(options?.context) ?? "");
    if (!homeId) throw new Error("account: a home's Vault key needs its home.");
    if (!inUse) throw vaultUnavailable();
    const known = kept.get(homeId);
    if (known && known.until > now()) return known.key;
    let row = await rowOf(options);
    if (!row) {
      const key = randomBytes(32);
      const lockedKey = await asked(() => inUse.lock(homeId, key), "lock a home's key");
      try {
        await vaultHomeKeys.create({ keeper: inUse.name, lockedKey }, { ...passedOn(options), returning: "id" });
        return remember(homeId, key);
      } catch (error) {
        if (!lostRace(error)) throw error;
        row = await rowOf(options);
      }
    }
    const used = keeperOf(row.keeper);
    return remember(homeId, await asked(() => used.unlock(homeId, row.lockedKey), "unlock a home's key"));
  }

  /**
   * A sealed Vault value opened (D-264): under its home's key, or MERCBOT_VAULT_KEY for one sealed before home keys.
   * @param {object} sealed
   * @param {object} options the call's options: its home
   */
  async function open(sealed, options) {
    const opened = openVaultSecret(sealed, { homeKey: sealed?.v === 2 ? await homeKey(options) : null, envKey });
    if (!opened) throw vaultUnavailable();
    return opened;
  }

  /** A value sealed under the call's home's key. */
  async function seal(value, options) {
    return sealForHome(value, await homeKey(options));
  }

  /** The system options for one home, as the upkeep reads and writes there. */
  const homeOptions = (reason, homeId) => ({ context: systemContext(reason).forWorkspace(String(homeId)) });

  /**
   * Every home key a keeper no longer in use locked, locked again by the one in use; a key whose row changed meanwhile
   * (another server's upkeep) is left to it. Answers how many moved.
   */
  async function rewrap() {
    if (!inUse) return 0;
    const options = { context: systemContext("move each home's Vault key to the key keeper in use") };
    let moved = 0;
    for (let batch = 0; batch < BATCHES; batch += 1) {
      const { records } = await vaultHomeKeys.query(
        { filters: { keeperNot: inUse.name }, fields: ["workspaceId", "keeper", "lockedKey"], sort: ["id"], page: { size: BATCH } },
        options
      );
      let changed = 0;
      for (const row of records) {
        let from;
        try {
          from = keeperOf(row.keeper);
        } catch {
          continue;
        }
        const homeId = String(row.workspaceId);
        const key = await asked(() => from.unlock(homeId, row.lockedKey), "unlock a home's key");
        const lockedKey = await asked(() => inUse.lock(homeId, key), "lock a home's key");
        const done = await vaultHomeKeys.patchWhere({ id: String(row.id), keeper: row.keeper }, { keeper: inUse.name, lockedKey }, { ...options, returning: "ids" });
        if (done.length) {
          moved += 1;
          changed += 1;
          kept.delete(homeId);
        }
      }
      if (records.length < BATCH || !changed) break;
    }
    return moved;
  }

  /**
   * Every Vault value sealed before home keys (`v: 1`, under MERCBOT_VAULT_KEY) sealed again under its home's key, one
   * home at a time; an item changed meanwhile is left as it is now. Needs MERCBOT_VAULT_KEY. Answers how many moved.
   */
  async function reseal() {
    if (!inUse || !envKey) return 0;
    const options = { context: systemContext("seal again under its home's key each Vault value sealed before home keys") };
    let moved = 0;
    for (let batch = 0; batch < BATCHES; batch += 1) {
      const { records } = await vaultItems.query(
        { filters: { sealedBefore: true }, fields: ["workspaceId", "data"], sort: ["id"], page: { size: BATCH } },
        options
      );
      let changed = 0;
      for (const record of records) {
        const home = homeOptions("seal a Vault value again under its home's key", record.workspaceId);
        const secret = sealForHome(openVaultSecret(record.data.secret, { envKey }), await homeKey(home));
        const done = await vaultItems.patchWhere(
          { id: String(record.id), sealedBefore: true },
          { data: { ...record.data, secret } },
          { ...options, returning: "ids" }
        );
        moved += done.length;
        changed += done.length;
      }
      if (records.length < BATCH || !changed) break;
    }
    return moved;
  }

  return Object.freeze({
    homeKey,
    open,
    seal,
    rewrap,
    reseal,
    inUse: inUse?.name ?? null
  });
}
