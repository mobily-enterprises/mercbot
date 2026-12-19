import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { vaultKey } from "./vaultCrypto.js";

// Mercbot's own key keeper (D-264): each home's Vault key locked with AES-256-GCM under MERCBOT_VAULT_KEY, the home's id
// bound in as additional data, so a locked key copied to another home's row never opens. A copy built on Mercbot may
// keep the home keys another way (`mercbot.vault-keeper`); keys this one locked keep opening here until they're moved.

const PREFIX = "local:v1:";

/**
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 * @returns {import("./types.js").VaultKeeper | null} null without MERCBOT_VAULT_KEY
 */
export function createLocalKeeper(env) {
  const master = vaultKey(env);
  if (!master) return null;
  async function lock(homeId, key) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", master, iv);
    cipher.setAAD(Buffer.from(String(homeId)));
    const data = Buffer.concat([cipher.update(key), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  }

  async function unlock(homeId, locked) {
    if (!String(locked).startsWith(PREFIX)) throw new Error("That home key wasn't locked by Mercbot's own keeper.");
    const bytes = Buffer.from(String(locked).slice(PREFIX.length), "base64");
    const decipher = createDecipheriv("aes-256-gcm", master, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(String(homeId)));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  }

  // MERCBOT_VAULT_KEY has one version: changing it is changing keys, not rotating one, so every lock is current.
  async function currentPrefix() {
    return PREFIX;
  }

  async function relock(_homeId, locked) {
    return locked;
  }

  /** Each key's answer in order, an Error in the place of one it can't do (types.js VaultKeeper). */
  const each = (entries, work) => Promise.all(entries.map((entry) => work(entry).catch((error) => error)));

  async function lockMany(entries) {
    return each(entries, ({ homeId, key }) => lock(homeId, key));
  }

  async function unlockMany(entries) {
    return each(entries, ({ homeId, locked }) => unlock(homeId, locked));
  }

  async function relockMany(entries) {
    return each(entries, ({ homeId, locked }) => relock(homeId, locked));
  }

  return Object.freeze({
    name: "local",
    lock,
    unlock,
    currentPrefix,
    relock,
    lockMany,
    unlockMany,
    relockMany
  });
}
