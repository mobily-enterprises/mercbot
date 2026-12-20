import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// What a package seals its secrets with is the account's sealed values (`mercbot.account`'s `sealed`, sealedValues.js),
// bound to their rows and kept by the key keeper in use; a package adds each column it seals to their re-seal upkeep
// with sealedColumn. The functions below are the format before them (`v: 1`, under MERCBOT_VAULT_KEY itself), which
// sealed values still open, and the Vault's own (`v: 2`, under each home's key, D-264).
export { SEALED_COLUMN_SEARCH, sealedColumn } from "./sealedColumns.js";

/**
 * Vault secrets (D-17): passwords, card numbers and codes are sealed with AES-256-GCM under
 * MERCBOT_VAULT_KEY (32 random bytes, base64) before they're stored, and checked when opened against their whole 16-byte
 * tag (a tag cut short is refused).
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} env
 */
export function vaultKey(env) {
  const raw = String(env.MERCBOT_VAULT_KEY || "");
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("MERCBOT_VAULT_KEY must be 32 bytes, base64-encoded.");
  return key;
}

export function seal(value, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
}

export function unseal(sealed, key) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  const text = Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8");
  return JSON.parse(text);
}

/**
 * A Vault value as it was sealed (D-264): `v: 2` under its home's own key, `v: 1` (before home keys) under
 * MERCBOT_VAULT_KEY. Null for a key that isn't there; the caller says why.
 * @param {{ v?: number, iv: string, tag: string, data: string }} sealed
 * @param {{ homeKey?: Buffer | null, envKey?: Buffer | null }} keys
 */
export function openVaultSecret(sealed, { homeKey = null, envKey = null }) {
  const key = sealed?.v === 2 ? homeKey : envKey;
  return key ? unseal(sealed, key) : null;
}

/** A Vault value sealed under its home's own key (D-264): `v: 2`. */
export const sealForHome = (value, homeKey) => ({ ...seal(value, homeKey), v: 2 });

/** Binary secrets, such as a bot's saved browser profile (D-19): sealed bytes, same key and mode. */
export function sealBytes(buffer, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

export function unsealBytes(sealed, key) {
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12), { authTagLength: 16 });
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}
