import { randomBytes } from "node:crypto";
import { passedOn, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { AccountError } from "./accountError.js";
import { likeLiteral } from "./likeLiteral.js";
import { openVaultSecret, sealForHome, vaultKey } from "./vaultCrypto.js";
import { vaultUnavailable } from "./vaultEntry.js";

// Each home's own Vault key (D-264). A home's hidden Vault values are sealed under its key; the key is stored only locked
// by a key keeper: a copy's own (`mercbot.vault-keeper`) when it has one, else Mercbot's (localKeeper.js, under
// MERCBOT_VAULT_KEY). An unlocked key is kept in this process for a few minutes, so a page of items or a bot's turn asks
// the keeper once, never once per item. Each web server's upkeep moves the keys a keeper no longer in use locked to the
// one in use, locks them again under the newest version of its key after it's rotated, and seals again under its home's
// key every value sealed before home keys, a batch at a time. Each search reads only the rows it moves (the keeper index,
// ix_vault_items_sealed_before), so an upkeep with nothing to move costs nothing however many homes there are.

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

/**
 * A keeper's answer to locking, refused unless it's a lock: a home key is stored only locked, so storing anything else
 * would lose the key, and every value sealed under it, for good.
 */
function lockOf(locked) {
  if (typeof locked !== "string" || !locked) throw new Error("it answered without a locked key");
  return locked;
}

/** Whether an insert lost to another for the same unique row. */
const lostRace = (error) => error?.code === "23505" || error?.cause?.code === "23505";

/** The search entries the home keys and the items' upkeep use beyond their tables' own fields. */
export const VAULT_HOME_KEY_SEARCH = Object.freeze({
  // The rows after an id: the upkeep walks forward, so a row it has to leave never stops the ones after it.
  idAfter: Object.freeze({ type: "id", actualField: "id", filterOperator: ">" }),
  // Keys whose lock doesn't start with the keeper's newest prefix: locked under an older version of its key.
  lockedBefore: Object.freeze({
    type: "string",
    applyFilter(query, input, { column }) {
      query.whereNot(column("lockedKey"), "like", `${likeLiteral(input)}%`);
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
  /** The newest version of the keeper's key every home key was found locked under, so the upkeep reads them again only after a rotation. */
  let relockedUnder = null;
  /** Where each upkeep walk stopped at its cap, so the next upkeep goes on from there. */
  const resumeAfter = new Map();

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
      const lockedKey = await asked(async () => lockOf(await inUse.lock(homeId, key)), "lock a home's key");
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
   * Each row an upkeep's search finds, a batch at a time walking forward by id, so a row it has to leave never stops the
   * ones after it; at most BATCHES batches, the next upkeep going on from where this one stopped (`walk` names it), so
   * rows left behind never hide the ones after them. Answers whether it read every row, from the first to the last.
   * @param {string} walk
   * @param {any} handle the table's handle
   * @param {{ filters: object, fields: string[] }} search
   * @param {object} options
   * @param {(row: any) => Promise<void>} visit
   */
  async function eachRow(walk, handle, { filters, fields }, options, visit) {
    const started = resumeAfter.get(walk) ?? null;
    let after = started;
    for (let batch = 0; batch < BATCHES; batch += 1) {
      const query = { filters: { ...filters, ...(after ? { idAfter: after } : {}) }, fields, sort: ["id"], page: { size: BATCH } };
      const { records } = await handle.query(query, options);
      for (const row of records) await visit(row);
      if (records.length < BATCH) {
        resumeAfter.delete(walk);
        return started === null;
      }
      after = String(records.at(-1).id);
    }
    resumeAfter.set(walk, after);
    return false;
  }

  /**
   * Every home key Mercbot's own keeper locked, locked again by a copy's keeper in use and stored once that lock opens
   * back to the key, so a key the keeper can't lock (or locks wrongly) stays as it was and the keys after it still move;
   * a key whose row changed meanwhile (another server's upkeep) is left to it. Keys any other keeper locked can't be
   * opened here, so they're never read. Answers how many moved.
   */
  async function rewrap() {
    if (!keeper || !localKeeper) return 0;
    const options = { context: systemContext("move each home's Vault key to the key keeper in use") };
    let moved = 0;
    await eachRow("rewrap", vaultHomeKeys, { filters: { keeper: localKeeper.name }, fields: ["workspaceId", "keeper", "lockedKey"] }, options, async (row) => {
      const homeId = String(row.workspaceId);
      let key;
      try {
        key = await asked(() => localKeeper.unlock(homeId, row.lockedKey), "unlock a home's key");
      } catch {
        // A key no keeper here opens (one gone, or locked under another key) is left as it is; the log said why.
        return;
      }
      let lockedKey;
      try {
        // The new lock is stored only once it opens back to the key: the old one stays until then.
        lockedKey = await asked(async () => {
          const locked = lockOf(await inUse.lock(homeId, key));
          if (!key.equals(await inUse.unlock(homeId, locked))) throw new Error("its lock didn't open back to the key");
          return locked;
        }, "lock a home's key");
      } catch {
        return;
      }
      const done = await vaultHomeKeys.patchWhere({ id: String(row.id), keeper: row.keeper }, { keeper: inUse.name, lockedKey }, { ...options, returning: "ids" });
      if (done.length) {
        moved += 1;
        kept.delete(homeId);
      }
    });
    return moved;
  }

  /**
   * Every home key the keeper in use locked under an older version of its own key (one rotated since) locked again under
   * the newest, by the keeper itself, which never hands the key out; a row changed meanwhile is left to whoever changed
   * it. Once a run reads them all, first to last, and leaves none behind, the keys aren't read again until the newest
   * version changes: every key locked from then on is locked under it. Answers how many were locked again.
   */
  async function relock() {
    if (!inUse) return 0;
    const options = { context: systemContext("lock each home's Vault key again under the newest version of its keeper's key") };
    const current = await asked(() => inUse.currentPrefix(), "say its newest key version");
    if (current === relockedUnder) return 0;
    let moved = 0;
    let left = false;
    const search = { filters: { keeper: inUse.name, lockedBefore: current }, fields: ["workspaceId", "lockedKey"] };
    const readAll = await eachRow("relock", vaultHomeKeys, search, options, async (row) => {
      let lockedKey;
      try {
        lockedKey = await asked(async () => lockOf(await inUse.relock(String(row.workspaceId), row.lockedKey)), "lock a home's key again");
      } catch {
        left = true;
        return;
      }
      const done = await vaultHomeKeys.patchWhere({ id: String(row.id), keeper: inUse.name }, { lockedKey }, { ...options, returning: "ids" });
      moved += done.length;
    });
    if (readAll && !left) relockedUnder = current;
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
    await eachRow("reseal", vaultItems, { filters: { sealedBefore: true }, fields: ["workspaceId", "data"] }, options, async (record) => {
      let opened;
      try {
        opened = openVaultSecret(record.data.secret, { envKey });
      } catch {
        console.warn(`A Vault value (item ${record.id}) sealed before home keys doesn't open with MERCBOT_VAULT_KEY; it's left as it is.`);
        return;
      }
      const home = homeOptions("seal a Vault value again under its home's key", record.workspaceId);
      const secret = sealForHome(opened, await homeKey(home));
      const done = await vaultItems.patchWhere(
        { id: String(record.id), sealedBefore: true },
        { data: { ...record.data, secret } },
        { ...options, returning: "ids" }
      );
      moved += done.length;
    });
    return moved;
  }

  return Object.freeze({
    homeKey,
    open,
    seal,
    rewrap,
    relock,
    reseal,
    inUse: inUse?.name ?? null
  });
}
