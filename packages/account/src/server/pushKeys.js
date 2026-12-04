import { createECDH, hkdfSync } from "node:crypto";

// The server's web push keys (D-133, D-262): made from MERCBOT_PUSH_SECRET, so a copy needs nothing else set up and
// every subscription made since keeps working. JSKIT's push-core sends with them, as its PUSH_VAPID_* settings, which
// a copy may set itself instead. Without the secret or the settings, web push is off.

const base64url = (buffer) => Buffer.from(buffer).toString("base64url");

/**
 * The server's push keys, made from a secret: the same on every server and every start. Answers null without one.
 * @param {string | undefined} secret
 * @returns {{ publicKey: string, privateKey: string } | null}
 */
export function pushKeysOf(secret) {
  if (!secret) return null;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const privateKey = Buffer.from(hkdfSync("sha256", String(secret), "mercbot-push", `vapid-p256-${attempt}`, 32));
    const ecdh = createECDH("prime256v1");
    try {
      ecdh.setPrivateKey(privateKey);
    } catch {
      continue; // Outside the curve's range, one time in 2^32: the next one is.
    }
    return { publicKey: base64url(ecdh.getPublicKey()), privateKey: base64url(privateKey) };
  }
  return null;
}

/**
 * The environment with push-core's web push settings made from MERCBOT_PUSH_SECRET where none is set: the keys, and
 * the subject push services may write to, the copy's https address (APP_PUBLIC_URL) or a placeholder address. A copy
 * that sets any PUSH_VAPID_* setting keeps its own.
 * @template {Record<string, string | undefined>} Env
 * @param {Env} env
 * @returns {Env}
 */
export function withPushKeys(env) {
  const own = ["PUSH_VAPID_PUBLIC_KEY", "PUSH_VAPID_PRIVATE_KEY", "PUSH_VAPID_SUBJECT"].some((name) => String(env[name] ?? "").trim());
  const keys = own ? null : pushKeysOf(env.MERCBOT_PUSH_SECRET);
  if (!keys) return env;
  const subject = /^https:\/\//u.test(String(env.APP_PUBLIC_URL || "")) ? env.APP_PUBLIC_URL : "mailto:notifications@mercbot.invalid";
  return { ...env, PUSH_VAPID_PUBLIC_KEY: keys.publicKey, PUSH_VAPID_PRIVATE_KEY: keys.privateKey, PUSH_VAPID_SUBJECT: subject };
}
