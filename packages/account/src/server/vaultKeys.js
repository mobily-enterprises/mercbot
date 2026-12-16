import { randomBytes } from "node:crypto";
import os from "node:os";
import { passedOn, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { AccountError } from "./accountError.js";
import { claimJob } from "./jobs.js";
import { likeLiteral } from "./likeLiteral.js";
import { openVaultSecret, sealForHome, vaultKey } from "./vaultCrypto.js";
import { vaultUnavailable } from "./vaultEntry.js";

// Each home's own Vault key (D-264). A home's hidden Vault values are sealed under its key; the key is stored only locked
// by a key keeper: a copy's own (`mercbot.vault-keeper`) when it has one, else Mercbot's (localKeeper.js, under
// MERCBOT_VAULT_KEY). An unlocked key is kept in this process for a few minutes, so a page of items or a bot's turn asks
// the keeper once, never once per item. The upkeep, claimed once an hour across the web servers (usage_jobs), moves the
// keys a keeper no longer in use locked to the one in use, locks them again under the newest version of its key after
// it's rotated, and seals again under its home's key every value sealed before home keys, a batch at a time: each batch
// of keys is one call to a keeper that takes many at once (else one per key) and one write. A keeper's own failure stops
// the upkeep at once, said once, until the next hour. Each search reads only the rows it moves (the keeper index,
// ix_vault_items_sealed_before), so an upkeep with nothing to move costs nothing however many homes there are.

/** How long an unlocked home key stays in this process, and how many homes' keys it keeps at most. */
const KEPT_MS = 5 * 60 * 1000;
const KEPT_HOMES = 1000;
/** Rows one upkeep batch moves, and the batches one upkeep runs at most; the next upkeep goes on from there. */
const BATCH = 100;
const BATCHES = 20;
/** The upkeep's job in usage_jobs, claimed for each hour ("YYYYMMDDHH"), and how long a claim's row is kept. */
const UPKEEP_JOB = "vault-keys";
const hourOf = (at) => at.toISOString().slice(0, 13).replace(/\D/gu, "");
const CLAIMS_KEPT_MS = 24 * 60 * 60 * 1000;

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

/**
 * The keeper itself failed (unreachable, timed out, or a call for many keys that threw), not one key: the upkeep stops
 * there, and the next one tries again.
 */
class KeeperDown extends Error {}

/** The one-key call each of a keeper's optional calls for many keys stands for. */
const ONE_AT_A_TIME = Object.freeze({
  lockMany: (keeper, { homeId, key }) => keeper.lock(homeId, key),
  unlockMany: (keeper, { homeId, locked }) => keeper.unlock(homeId, locked),
  relockMany: (keeper, { homeId, locked }) => keeper.relock(homeId, locked)
});

/**
 * A keeper's answers for a batch of keys, in order, each the answer or an Error for that key alone: in one call when
 * the keeper takes many at once (`lockMany`, `unlockMany`, `relockMany`), else one call per key. A failure that is the
 * keeper's own (a call for many that throws or answers another count, or a one-key call's error marked `unreachable`)
 * throws KeeperDown.
 * @param {import("./types.js").VaultKeeper} keeper
 * @param {"lockMany" | "unlockMany" | "relockMany"} call
 * @param {Array<{ homeId: string, key?: Buffer, locked?: string }>} entries
 */
async function askKeeper(keeper, call, entries) {
  if (!entries.length) return [];
  // readable-check: allow required-collaborators - optional operation: a keeper's calls for many keys are optional (types.js VaultKeeper); without them each key is one call
  if (typeof keeper[call] === "function") {
    let answers;
    try {
      answers = await keeper[call](entries);
    } catch (error) {
      throw new KeeperDown(error?.message || String(error));
    }
    if (!Array.isArray(answers) || answers.length !== entries.length) {
      throw new KeeperDown(`its ${call} answered ${Array.isArray(answers) ? answers.length : "no"} answers for ${entries.length} keys`);
    }
    return answers;
  }
  const answers = [];
  for (const entry of entries) {
    try {
      answers.push(await ONE_AT_A_TIME[call](keeper, entry));
    } catch (error) {
      if (error?.unreachable) throw new KeeperDown(error?.message || String(error));
      answers.push(error instanceof Error ? error : new Error(String(error)));
    }
  }
  return answers;
}

/** Whether an insert lost to another for the same unique row. */
const lostRace = (error) => error?.code === "23505" || error?.cause?.code === "23505";

/** What's wrong with a keeper's answer that should be a lock, or a key: a home key is stored only locked (lockOf). */
const notALock = (answer) => (typeof answer === "string" && answer ? null : "it answered without a locked key");
const notAKey = (answer) => (Buffer.isBuffer(answer) ? null : "it answered without a key");

/**
 * The search entries the upkeep uses on what chats were given (D-263): the rows after an id, and those keeping a
 * retired value sealed before home keys (`v: 1`).
 */
export const VAULT_GIVEN_SEARCH = Object.freeze({
  idAfter: Object.freeze({ type: "id", actualField: "id", filterOperator: ">" }),
  retiredSealedBefore: Object.freeze({
    type: "boolean",
    applyFilter(query, _input, { column }) {
      // "\\?" is jsonpath's filter, kept from knex's bindings.
      query.whereRaw(`jsonb_path_exists(??, '$[*].secret \\? (@.v == 1 || @.v == "1")')`, [column("retired")]);
    }
  })
});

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
 * @param {{ vaultHomeKeys: any, vaultItems: any, vaultGivenItems: any }} dependencies.resources the account feature's handles
 * @param {import("./types.js").VaultKeeper | null} dependencies.keeper a copy's own keeper, or null
 * @param {import("./types.js").VaultKeeper | null} dependencies.localKeeper Mercbot's own, or null without MERCBOT_VAULT_KEY
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {(reason: string) => any} dependencies.systemContext for the upkeep, which works in every home
 * @param {() => number} [dependencies.now]
 * @param {string} [dependencies.server] who this server is, in the upkeep's claim
 */
export function createVaultKeys({
  resources, keeper, localKeeper, env, systemContext, now = Date.now, server = `${os.hostname()}:${process.pid}`.slice(0, 120)
}) {
  const { vaultHomeKeys, vaultItems, vaultGivenItems, usageJobs } = resources;
  const inUse = keeper || localKeeper;
  const envKey = vaultKey(env);
  /** @type {Map<string, { key: Buffer, until: number }>} */
  const kept = new Map();
  /** The newest version of the keeper's key every home key was found locked under, so the upkeep reads them again only after a rotation. */
  let relockedUnder = null;
  /**
   * Where each upkeep walk stopped at its cap, so the next upkeep goes on from there: kept with the hour's claim, since
   * the next hour's may run on another web server (D-15), and read back from the last claim as each upkeep starts.
   */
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
   * Each batch of rows an upkeep's search finds, walking forward by id, so a row it has to leave never stops the ones
   * after it; at most BATCHES batches, the next upkeep going on from where this one stopped (`walk` names it), so rows
   * left behind never hide the ones after them. Answers whether it read every row, from the first to the last. A keeper
   * that fails (KeeperDown) stops the walk where it was, and the next upkeep starts it from the same place.
   * @param {string} walk
   * @param {any} handle the table's handle
   * @param {{ filters: object, fields: string[] }} search
   * @param {object} options
   * @param {(rows: any[]) => Promise<void>} visit
   */
  async function eachBatch(walk, handle, { filters, fields }, options, visit) {
    const started = resumeAfter.get(walk) ?? null;
    let after = started;
    for (let batch = 0; batch < BATCHES; batch += 1) {
      const query = { filters: { ...filters, ...(after ? { idAfter: after } : {}) }, fields, sort: ["id"], page: { size: BATCH } };
      const { records } = await handle.query(query, options);
      if (records.length) await visit(records);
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
   * A keeper's answer about one key, or null when it's an Error for that key or `problemOf` finds one in it: said in the
   * log without any key, and the key left as it is.
   */
  function answerOf(answer, what, problemOf) {
    const problem = answer instanceof Error ? answer.message || String(answer) : problemOf(answer);
    if (!problem) return answer;
    console.warn(`The vault's key keeper failed to ${what}: ${problem}`);
    return null;
  }

  /**
   * An upkeep walk, stopped by a keeper that fails (KeeperDown): said once in the log, and the next upkeep tries again.
   * Answers whether the keeper answered throughout.
   */
  async function reached(walk) {
    try {
      await walk();
      return true;
    } catch (error) {
      if (!(error instanceof KeeperDown)) throw error;
      console.warn(`The vault's key keeper isn't reachable (${error.message}); the upkeep stops here and tries again next time.`);
      return false;
    }
  }

  /**
   * Stores each batch's new locks in one write, only on rows still locked by `was` (a row another server's upkeep
   * changed meanwhile is left to it). Answers the ids written.
   */
  async function store(changes, was, options) {
    if (!changes.length) return [];
    const written = await vaultHomeKeys.patchMany(changes, { ...options, onlyIf: { keeper: was }, missing: "skip", returning: "ids" });
    return written.map(String);
  }

  /**
   * Every home key Mercbot's own keeper locked, locked again by a copy's keeper in use and stored once that lock opens
   * back to the key, so a key the keeper can't lock (or locks wrongly) stays as it was and the keys after it still move;
   * a key whose row changed meanwhile (another server's upkeep) is left to it. Keys any other keeper locked can't be
   * opened here, so they're never read. A batch of 100 keys is one call of each kind to a keeper that takes many at once,
   * and one write. Answers how many moved, and whether the keeper answered throughout.
   */
  async function moveKeys() {
    if (!keeper || !localKeeper) return { moved: 0, reached: true };
    const options = { context: systemContext("move each home's Vault key to the key keeper in use") };
    let moved = 0;
    const search = { filters: { keeper: localKeeper.name }, fields: ["workspaceId", "keeper", "lockedKey"] };
    const answered = await reached(() => eachBatch("rewrap", vaultHomeKeys, search, options, async (rows) => {
      const homes = rows.map((row) => ({ id: String(row.id), homeId: String(row.workspaceId), locked: row.lockedKey }));
      // A key no keeper here opens (one gone, or locked under another key) is left as it is; the log says why.
      const opened = await askKeeper(localKeeper, "unlockMany", homes);
      const keys = homes
        .map((home, n) => ({ ...home, key: answerOf(opened[n], "unlock a home's key", notAKey) }))
        .filter((home) => home.key);
      const locks = await askKeeper(inUse, "lockMany", keys);
      const locked = keys.map((home, n) => ({ ...home, locked: answerOf(locks[n], "lock a home's key", notALock) })).filter((home) => home.locked);
      // The new lock is stored only once it opens back to the key: the old one stays until then.
      const checks = await askKeeper(inUse, "unlockMany", locked);
      const sound = locked.filter((home, n) => answerOf(checks[n], "lock a home's key", (back) => (
        Buffer.isBuffer(back) && home.key.equals(back) ? null : "its lock didn't open back to the key"
      )));
      const changes = sound.map((home) => ({ id: home.id, keeper: inUse.name, lockedKey: home.locked }));
      const written = new Set(await store(changes, localKeeper.name, options));
      for (const home of sound) {
        if (!written.has(home.id)) continue;
        moved += 1;
        kept.delete(home.homeId);
      }
    }));
    return { moved, reached: answered };
  }

  /** How many home keys the upkeep moved to the keeper in use (moveKeys). */
  async function rewrap() {
    return (await moveKeys()).moved;
  }

  /**
   * Every home key the keeper in use locked under an older version of its own key (one rotated since) locked again under
   * the newest, by the keeper itself, which never hands the key out; a row changed meanwhile is left to whoever changed
   * it. A batch of 100 keys is one call to a keeper that takes many at once, and one write. Once a run reads them all,
   * first to last, and leaves none behind, the keys aren't read again until the newest version changes: every key locked
   * from then on is locked under it. Answers how many were locked again, and whether the keeper answered throughout.
   */
  async function relockKeys() {
    if (!inUse) return { relocked: 0, reached: true };
    const options = { context: systemContext("lock each home's Vault key again under the newest version of its keeper's key") };
    let relocked = 0;
    const answered = await reached(async () => {
      let current;
      try {
        current = await inUse.currentPrefix();
      } catch (error) {
        throw new KeeperDown(error?.message || String(error));
      }
      if (current === relockedUnder) return;
      let left = false;
      const search = { filters: { keeper: inUse.name, lockedBefore: current }, fields: ["workspaceId", "lockedKey"] };
      const readAll = await eachBatch("relock", vaultHomeKeys, search, options, async (rows) => {
        const homes = rows.map((row) => ({ id: String(row.id), homeId: String(row.workspaceId), locked: row.lockedKey }));
        const answers = await askKeeper(inUse, "relockMany", homes);
        const changes = [];
        homes.forEach((home, n) => {
          const lockedKey = answerOf(answers[n], "lock a home's key again", notALock);
          if (lockedKey) changes.push({ id: home.id, lockedKey });
          else left = true;
        });
        relocked += (await store(changes, inUse.name, options)).length;
      });
      if (readAll && !left) relockedUnder = current;
    });
    return { relocked, reached: answered };
  }

  /** How many home keys the upkeep locked again under the keeper's newest version (relockKeys). */
  async function relock() {
    return (await relockKeys()).relocked;
  }

  /**
   * Every Vault value sealed before home keys (`v: 1`, under MERCBOT_VAULT_KEY) sealed again under its home's key, a
   * batch at a time: each home's key is had first, then the batch's rows are locked and written in one statement. An
   * item whose sealed value changed meanwhile is left as it is now. The values chats were given before their item was
   * changed or deleted (`vault_given_items.retired`, D-263) are moved the same way (resealRetired). Needs
   * MERCBOT_VAULT_KEY. Answers how many values moved.
   */
  async function reseal() {
    if (!inUse || !envKey) return 0;
    const options = { context: systemContext("seal again under its home's key each Vault value sealed before home keys") };
    let moved = 0;
    await eachBatch("reseal", vaultItems, { filters: { sealedBefore: true }, fields: ["workspaceId", "data"] }, options, async (records) => {
      // Each value opened, and its home's key had, before the rows are locked: a keeper is never asked while they're held.
      const sealed = new Map();
      for (const record of records) {
        let opened;
        try {
          opened = openVaultSecret(record.data.secret, { envKey });
        } catch {
          console.warn(`A Vault value (item ${record.id}) sealed before home keys doesn't open with MERCBOT_VAULT_KEY; it's left as it is.`);
          continue;
        }
        const key = await homeKey(homeOptions("seal a Vault value again under its home's key", record.workspaceId));
        sealed.set(String(record.id), { was: JSON.stringify(record.data.secret), secret: sealForHome(opened, key) });
      }
      if (!sealed.size) return;
      moved += await vaultItems.withTransaction(options, async (txOptions) => {
        const locked = await vaultItems.lockMany([...sealed.keys()], { ...txOptions, missing: "skip", fields: ["data"] });
        const changes = locked
          .filter((row) => JSON.stringify(row.data?.secret) === sealed.get(String(row.id)).was)
          .map((row) => ({ id: String(row.id), data: { ...row.data, secret: sealed.get(String(row.id)).secret } }));
        if (!changes.length) return 0;
        return (await vaultItems.patchMany(changes, { ...txOptions, missing: "skip", returning: "ids" })).length;
      });
    });
    return moved + await resealRetired(options);
  }

  /**
   * Each chat's retired values sealed before home keys sealed again under its home's key (reseal): each opened, and its
   * home's key had, before the rows are locked; a row whose retired values changed meanwhile is left as it is now. A
   * value that doesn't open with MERCBOT_VAULT_KEY is left as it is. Answers how many values moved.
   */
  async function resealRetired(options) {
    let moved = 0;
    const search = { filters: { retiredSealedBefore: true }, fields: ["workspaceId", "retired"] };
    await eachBatch("resealRetired", vaultGivenItems, search, options, async (rows) => {
      const sealed = new Map();
      for (const row of rows) {
        let count = 0;
        const retired = [];
        for (const entry of row.retired || []) {
          if (String(entry?.secret?.v) !== "1") {
            retired.push(entry);
            continue;
          }
          let opened;
          try {
            opened = openVaultSecret(entry.secret, { envKey });
          } catch {
            console.warn(`A retired Vault value (given row ${row.id}) sealed before home keys doesn't open with MERCBOT_VAULT_KEY; it's left as it is.`);
            retired.push(entry);
            continue;
          }
          const key = await homeKey(homeOptions("seal a Vault value again under its home's key", row.workspaceId));
          retired.push({ ...entry, secret: sealForHome(opened, key) });
          count += 1;
        }
        if (count) sealed.set(String(row.id), { was: JSON.stringify(row.retired), retired, count });
      }
      if (!sealed.size) return;
      moved += await vaultGivenItems.withTransaction(options, async (txOptions) => {
        const locked = await vaultGivenItems.lockMany([...sealed.keys()], { ...txOptions, missing: "skip", fields: ["retired"] });
        const kept = locked.filter((row) => JSON.stringify(row.retired) === sealed.get(String(row.id)).was);
        if (!kept.length) return 0;
        const changes = kept.map((row) => ({ id: String(row.id), retired: sealed.get(String(row.id)).retired }));
        await vaultGivenItems.patchMany(changes, { ...txOptions, missing: "skip", returning: "none" });
        return kept.reduce((sum, row) => sum + sealed.get(String(row.id)).count, 0);
      });
    });
    return moved;
  }

  /**
   * Where the walks of the last upkeep before `period` stopped, kept with its claim (`details.resumeAfter`), on whichever
   * web server it ran (D-15): this upkeep's walks go on from there. One read of one row.
   */
  async function resumeFromLast(period, options) {
    const { records } = await usageJobs.query(
      { filters: { job: UPKEEP_JOB, periodBefore: period }, sort: ["-period"], page: { size: 1 }, fields: ["details"] },
      options
    );
    const left = records[0]?.details?.resumeAfter;
    resumeAfter.clear();
    for (const [walk, after] of Object.entries(left && typeof left === "object" ? left : {})) {
      if (/^\d+$/u.test(String(after))) resumeAfter.set(walk, String(after));
    }
  }

  /**
   * The hourly upkeep (D-264, D-15): claimed for its hour in usage_jobs, so of the web servers whose upkeep comes in one
   * hour, one runs it and the others skip (null). It moves keys to the keeper in use, locks them again under its newest
   * version, and seals old values again; a keeper that fails stops it there, until the next hour. Each walk goes on from
   * where the last upkeep's stopped, on whichever server that ran, and where this one's stop is kept with its claim.
   * Claims older than a day go as each run starts. Answers what it did, or null when it had no keeper or another server
   * has the hour.
   */
  async function upkeep() {
    if (!inUse) return null;
    const at = new Date(now());
    const period = hourOf(at);
    const options = { context: systemContext("claim this hour's upkeep of the homes' Vault keys") };
    if (!(await claimJob({ jobs: usageJobs, job: UPKEEP_JOB, period, server, at, options }))) return null;
    await usageJobs.deleteWhere({ job: UPKEEP_JOB, claimedBefore: new Date(at.getTime() - CLAIMS_KEPT_MS).toISOString() }, { ...options, returning: "count" });
    await resumeFromLast(period, options);
    const done = { moved: 0, relocked: 0, resealed: 0 };
    try {
      const moving = await moveKeys();
      done.moved = moving.moved;
      if (!moving.reached) return done;
      const relocking = await relockKeys();
      done.relocked = relocking.relocked;
      if (!relocking.reached) return done;
      done.resealed = await reseal();
      return done;
    } finally {
      await usageJobs.patchWhere(
        { job: UPKEEP_JOB, period },
        { details: { resumeAfter: Object.fromEntries(resumeAfter) } },
        { ...options, returning: "count" }
      );
    }
  }

  return Object.freeze({
    homeKey,
    open,
    seal,
    rewrap,
    relock,
    reseal,
    upkeep,
    inUse: inUse?.name ?? null
  });
}
