import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AccountError } from "./accountError.js";
import { unseal, unsealBytes, vaultKey } from "./vaultCrypto.js";

// The secrets Mercbot seals besides the Vault's values (D-17, D-264): connected accounts' keys, sign-ins' verifiers,
// kept withdrawals, apps' registrations, the link to a hub, scripts' secret headers, a home's storage and website
// details, and bots' saved browsers. Each value is sealed with AES-256-GCM under a key of its own (envelope
// encryption), and that key is stored with it only locked by the key keeper in use: a copy's own
// (`mercbot.vault-keeper`), else OpenBao's transit engine when its settings are given (openBaoKeeper.js), else Mercbot's
// own under MERCBOT_VAULT_KEY (localKeeper.js). Its key is locked for its column ("plugin_accounts:tokens", the keeper's
// context), and the value bound to its row as additional data ("plugin_accounts:tokens:42"), so a value copied to
// another row, or another column, never opens. An unlocked key is kept in this process for a few minutes, so a value
// read again soon doesn't ask the keeper again. A value sealed before (`v: 1`: under MERCBOT_VAULT_KEY itself, unbound)
// keeps opening until it's sealed again (`reseal`), which binds it to its row and moves it to the keeper in use and the
// newest version of its key; the re-seal upkeep (sealedUpkeep.js) does that to every sealed column, a batch at a time.

/** This format's mark: `{ v: 3, keeper, key, iv, tag, data }`. */
export const SEALED = 3;
/** Sealed bytes start with this, then the header's length (4 bytes) and its JSON `{ keeper, key }`, the iv, the tag, the data. */
const BYTES_MARK = Buffer.from("MBSEAL3\n");
/** How long an unlocked key stays in this process, and how many it keeps at most. */
const KEPT_MS = 5 * 60 * 1000;
const KEPT_KEYS = 1000;

/** The answer while the keeper that locked a value's key can't be asked. */
export const keeperMissing = () => new AccountError(503, "The vault's key keeper isn't reachable right now. Try again in a moment.", {
  code: "account_vault_keeper_missing"
});

/** The answer on a server with no key keeper at all: nothing can be sealed or opened. */
const unavailable = () => new AccountError(503, "This server can't keep secrets: whoever runs this copy sets MERCBOT_VAULT_KEY.", {
  code: "account_sealed_values_unavailable"
});

/** A value that doesn't open under its row: sealed for another place, damaged, or a key no keeper here opens. */
const notOpened = () => new Error("A sealed value didn't open: it was sealed for another place, or it changed.");

/** A failure of the keeper itself, the same for every value (unreachable, or not in use here). */
const keeperOwn = (message) => Object.assign(new Error(message), { unreachable: true });

/** What binds a value to its row: its column's place and the row's own name. */
const boundTo = (place, row) => Buffer.from(`${place}:${row}`);

function encrypt(plain, key, bound) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(bound);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), data };
}

function decrypt({ iv, tag, data }, key, bound) {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    decipher.setAAD(bound);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]);
  } catch {
    throw notOpened();
  }
}

/** Sealed bytes' header and parts, or null for bytes sealed before (iv, tag, data under MERCBOT_VAULT_KEY). */
function bytesParts(sealed) {
  if (!Buffer.isBuffer(sealed) || !sealed.subarray(0, BYTES_MARK.length).equals(BYTES_MARK)) return null;
  const length = sealed.readUInt32BE(BYTES_MARK.length);
  const start = BYTES_MARK.length + 4;
  const header = JSON.parse(sealed.subarray(start, start + length).toString("utf8"));
  const body = sealed.subarray(start + length);
  return { header, parts: { iv: body.subarray(0, 12), tag: body.subarray(12, 28), data: body.subarray(28) } };
}

/**
 * @param {object} dependencies
 * @param {import("./types.js").VaultKeeper | null} dependencies.keeper a copy's own keeper or OpenBao's, or null
 * @param {import("./types.js").VaultKeeper | null} dependencies.localKeeper Mercbot's own, or null without MERCBOT_VAULT_KEY
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env MERCBOT_VAULT_KEY, for values sealed before
 * @param {() => number} [dependencies.now]
 */
export function createSealedValues({ keeper, localKeeper, env, now = Date.now }) {
  const inUse = keeper || localKeeper;
  const envKey = vaultKey(env);
  /** @type {Map<string, { key: Buffer, until: number }>} */
  const kept = new Map();

  function keeperNamed(name) {
    if (inUse && name === inUse.name) return inUse;
    if (localKeeper && name === localKeeper.name) return localKeeper;
    throw keeperOwn(`the keeper "${String(name).slice(0, 40)}" that locked it isn't in use on this server`);
  }

  function remember(name, place, locked, key) {
    const at = `${name}\n${place}\n${locked}`;
    kept.delete(at);
    kept.set(at, { key, until: now() + KEPT_MS });
    while (kept.size > KEPT_KEYS) kept.delete(kept.keys().next().value);
    return key;
  }

  /** A new key locked by the keeper in use for `place`, kept unlocked a few minutes. */
  async function newKey(place) {
    const key = randomBytes(32);
    const locked = await inUse.lock(place, key);
    if (typeof locked !== "string" || !locked) throw keeperOwn("it answered without a locked key");
    return { key: remember(inUse.name, place, locked, key), locked };
  }

  /** A value's key unlocked by the keeper that locked it, or as kept. A key that doesn't open for `place` isn't this value's. */
  async function keyOf(name, place, locked) {
    const known = kept.get(`${name}\n${place}\n${locked}`);
    if (known && known.until > now()) return known.key;
    const used = keeperNamed(name);
    let key;
    try {
      key = await used.unlock(place, String(locked));
    } catch (error) {
      if (error?.unreachable) throw error;
      throw notOpened();
    }
    if (!Buffer.isBuffer(key) || key.length !== 32) throw keeperOwn("it answered without a key");
    return remember(name, place, locked, key);
  }

  /** The keeper's own failure, said once in the log without any value, and to people as the keeper being unreachable. */
  async function asked(work, what) {
    try {
      return await work();
    } catch (error) {
      if (!error?.unreachable) throw error;
      console.warn(`The key keeper failed to ${what}: ${error.message}`);
      throw keeperMissing();
    }
  }

  function needsKeeper() {
    if (!inUse) throw unavailable();
  }

  /** A value sealed before (`v: 1`), opened under MERCBOT_VAULT_KEY. */
  function openedBefore(sealed) {
    if (!envKey) throw new Error("A sealed value didn't open: it was sealed under MERCBOT_VAULT_KEY, which this server doesn't have.");
    try {
      return unseal(sealed, envKey);
    } catch {
      throw notOpened();
    }
  }

  const partsOf = (sealed) => ({ iv: Buffer.from(String(sealed.iv), "base64"), tag: Buffer.from(String(sealed.tag), "base64"), data: Buffer.from(String(sealed.data), "base64") });

  async function sealNow(value, place, row) {
    const { key, locked } = await newKey(place);
    const { iv, tag, data } = encrypt(Buffer.from(JSON.stringify(value), "utf8"), key, boundTo(place, row));
    return { v: SEALED, keeper: inUse.name, key: locked, iv: iv.toString("base64"), tag: tag.toString("base64"), data: data.toString("base64") };
  }

  async function openNow(sealed, place, row) {
    if (sealed?.v === SEALED) {
      const key = await keyOf(sealed.keeper, place, sealed.key);
      return JSON.parse(decrypt(partsOf(sealed), key, boundTo(place, row)).toString("utf8"));
    }
    if (sealed?.v === 1) return openedBefore(sealed);
    throw notOpened();
  }

  /**
   * A value sealed for its row: `place` names its table and column ("plugin_accounts:tokens"), `row` the row (its id,
   * or the key that names it for good). Without any keeper, 503; while the keeper can't be reached, 503.
   * @param {unknown} value anything JSON holds
   * @param {string} place
   * @param {string | number} row
   */
  async function seal(value, place, row) {
    needsKeeper();
    return asked(() => sealNow(value, place, row), "seal a value");
  }

  /**
   * A sealed value opened on its row: one sealed for another row, or changed, is refused; one sealed before opens under
   * MERCBOT_VAULT_KEY. While the keeper that locked its key can't be reached (or isn't in use here), 503.
   * @param {object} sealed
   * @param {string} place
   * @param {string | number} row
   */
  async function open(sealed, place, row) {
    return asked(() => openNow(sealed, place, row), "open a sealed value");
  }

  /** Bytes sealed for their row, as `seal`: the mark, a header naming the keeper and the locked key, then the sealed bytes. */
  async function sealBytes(buffer, place, row) {
    needsKeeper();
    return asked(async () => {
      const { key, locked } = await newKey(place);
      const header = Buffer.from(JSON.stringify({ keeper: inUse.name, key: locked }), "utf8");
      const length = Buffer.alloc(4);
      length.writeUInt32BE(header.length);
      const { iv, tag, data } = encrypt(buffer, key, boundTo(place, row));
      return Buffer.concat([BYTES_MARK, length, header, iv, tag, data]);
    }, "seal a value");
  }

  /** Sealed bytes opened on their row, as `open`; bytes sealed before open under MERCBOT_VAULT_KEY. */
  async function openBytes(sealed, place, row) {
    return asked(async () => {
      const found = bytesParts(sealed);
      if (!found) {
        if (!envKey) throw new Error("A sealed value didn't open: it was sealed under MERCBOT_VAULT_KEY, which this server doesn't have.");
        try {
          return unsealBytes(sealed, envKey);
        } catch {
          throw notOpened();
        }
      }
      const key = await keyOf(found.header.keeper, place, found.header.key);
      return decrypt(found.parts, key, boundTo(place, row));
    }, "open a sealed value");
  }

  /**
   * The value sealed again as the keeper in use seals now, or null when it already is: one sealed before is bound to its
   * row and sealed anew; one another keeper here locked has its key locked by the keeper in use, once the value opens on
   * its row; one locked under an older version of the keeper's key (rotated since) has its key locked again under the
   * newest by the keeper itself, which never hands it out. Throws for a value that doesn't open on its row, and, marked
   * `unreachable`, for the keeper's own failure (the re-seal upkeep stops there).
   * @param {object} sealed
   * @param {string} place
   * @param {string | number} row
   * @returns {Promise<object | null>}
   */
  async function reseal(sealed, place, row) {
    if (!inUse) return null;
    if (sealed?.v === 1) return sealNow(openedBefore(sealed), place, row);
    if (sealed?.v !== SEALED) throw notOpened();
    if (sealed.keeper === inUse.name) {
      const newest = await inUse.currentPrefix();
      if (String(sealed.key).startsWith(newest)) return null;
      const locked = await inUse.relock(place, String(sealed.key)).catch((error) => {
        throw error?.unreachable ? error : notOpened();
      });
      if (typeof locked !== "string" || !locked) throw keeperOwn("it answered without a locked key");
      return { ...sealed, key: locked };
    }
    const key = await keyOf(sealed.keeper, place, sealed.key);
    decrypt(partsOf(sealed), key, boundTo(place, row));
    const locked = await inUse.lock(place, key);
    if (typeof locked !== "string" || !locked) throw keeperOwn("it answered without a locked key");
    remember(inUse.name, place, locked, key);
    return { ...sealed, keeper: inUse.name, key: locked };
  }

  /**
   * What every value sealed now is sealed under: the keeper in use and the newest version of its key. The re-seal
   * upkeep walks the sealed columns again only after it changes. Marked `unreachable` when the keeper can't say.
   */
  async function current() {
    if (!inUse) return "";
    return `${inUse.name} ${await inUse.currentPrefix()}`;
  }

  return Object.freeze({
    /** Whether this server can seal: some keeper is in use. */
    ready: Boolean(inUse),
    seal,
    open,
    sealBytes,
    openBytes,
    reseal,
    current
  });
}
