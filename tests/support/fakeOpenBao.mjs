import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import http from "node:http";
import https from "node:https";

// A stand-in for OpenBao (packages/account/src/server/openBaoKeeper.js, D-285), on a port the system picks, for tests only: never a real OpenBao. It
// signs in with AppRole (`POST /v1/auth/approle/login`), renews a token (`POST /v1/auth/token/renew-self`), and answers
// `POST /v1/<mount>/encrypt|decrypt|rewrap/<key>` and `GET /v1/<mount>/keys/<key>` as OpenBao's transit engine does for
// a key made with derived=true: the context binds each ciphertext, a wrong one fails (400), and a token it didn't issue
// or that ran out is 403. Its tokens carry the keeper's policy and nothing more, so with a good token anything else (another
// key, another operation, another mount, `sys/`) is 403 too, as OpenBao's ACL answers before any handler does. Like
// OpenBao's transit engine (Go's base64.StdEncoding), it refuses
// with 400 a plaintext or context that isn't padded base64, and like its token store a renewal of a token that isn't
// renewable ("lease is not renewable"). Tokens run out on the clock the test gives it. `rotate()` makes a new
// version of its key and keeps the old ones, as OpenBao does; each ciphertext names its version (`vault:v<n>:`). It
// counts the calls and keeps every token it issued. Given `tls` (a key and the certificate a test's own authority signed),
// it answers over https instead.

/**
 * @param {{ roleId: string, secretId: string, transitMount?: string, keyName: string, leaseSeconds?: number,
 *   renewable?: boolean, now?: () => number, tls?: { key: string, cert: string } }} settings
 */
export async function startFakeOpenBao({ roleId, secretId, transitMount = "transit", keyName, leaseSeconds = 3600, renewable = true, now = Date.now, tls = null }) {
  const versions = [randomBytes(32)];
  const calls = { login: 0, renew: 0, encrypt: 0, decrypt: 0, rewrap: 0, keys: 0 };
  /** @type {Map<string, number>} each token it issued, and when it runs out */
  const tokens = new Map();
  const issued = [];
  let refusingRenewals = false;
  let refusingTransit = false;
  const answer = (response, status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const valid = (token) => tokens.has(token) && tokens.get(token) > now();
  /** The bytes of padded base64 text, or null for anything else, as Go's base64.StdEncoding decodes it. */
  const base64 = (text) => {
    if (typeof text !== "string" || !text) return null;
    const bytes = Buffer.from(text, "base64");
    return bytes.toString("base64") === text ? bytes : null;
  };
  const auth = (token) => ({ auth: { client_token: token, lease_duration: leaseSeconds, renewable } });
  const encrypt = (plain, context) => {
    const version = versions.length;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", versions[version - 1], iv);
    cipher.setAAD(context);
    const data = Buffer.concat([cipher.update(plain), cipher.final()]);
    return `vault:v${version}:${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64")}`;
  };
  const decrypt = (ciphertext, context) => {
    const [, version, body] = /^vault:v(\d+):(.*)$/u.exec(String(ciphertext)) || [];
    const key = versions[Number(version) - 1];
    if (!key) throw new Error("no such version");
    const bytes = Buffer.from(body, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(context);
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  };
  const prefix = `/v1/${transitMount}/`;
  const server = (tls ? https : http).createServer(...(tls ? [tls] : []), async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const token = String(request.headers["x-vault-token"] || "");
    const path = request.url || "";
    if (request.method === "POST" && path === "/v1/auth/approle/login") {
      calls.login += 1;
      if (body.role_id !== roleId || body.secret_id !== secretId) return answer(response, 400, { errors: ["invalid role or secret ID"] });
      const fresh = randomBytes(16).toString("hex");
      tokens.set(fresh, now() + leaseSeconds * 1000);
      issued.push(fresh);
      return answer(response, 200, auth(fresh));
    }
    if (request.method === "POST" && path === "/v1/auth/token/renew-self") {
      calls.renew += 1;
      if (refusingRenewals || !valid(token)) return answer(response, 403, { errors: ["permission denied"] });
      if (!renewable) return answer(response, 400, { errors: ["lease is not renewable"] });
      tokens.set(token, now() + leaseSeconds * 1000);
      return answer(response, 200, auth(token));
    }
    // The keeper's policy: `read` on <mount>/keys/<key>, `update` on <mount>/encrypt|decrypt|rewrap/<key>, nothing else.
    const [operation, name, ...rest] = path.startsWith(prefix) ? path.slice(prefix.length).split("/") : [];
    const allowed = path.startsWith(prefix) && !rest.length && decodeURIComponent(name || "") === keyName &&
      (request.method === "GET" ? operation === "keys" : request.method === "POST" && ["encrypt", "decrypt", "rewrap"].includes(operation));
    if (refusingTransit || !valid(token) || !allowed) return answer(response, 403, { errors: ["permission denied"] });
    if (operation === "keys") {
      calls.keys += 1;
      return answer(response, 200, { data: { name: keyName, derived: true, latest_version: versions.length } });
    }
    const plaintext = operation === "encrypt" ? base64(body.plaintext) : null;
    if (operation === "encrypt" && !plaintext) return answer(response, 400, { errors: ["illegal base64 data in plaintext"] });
    if (body.context === undefined || body.context === "") return answer(response, 400, { errors: ["context required for derived key"] });
    const context = base64(body.context);
    if (!context) return answer(response, 400, { errors: ["illegal base64 data in context"] });
    calls[operation] += 1;
    try {
      if (operation === "encrypt") return answer(response, 200, { data: { ciphertext: encrypt(plaintext, context) } });
      const plain = decrypt(body.ciphertext, context);
      if (operation === "rewrap") return answer(response, 200, { data: { ciphertext: encrypt(plain, context) } });
      return answer(response, 200, { data: { plaintext: plain.toString("base64") } });
    } catch {
      return answer(response, 400, { errors: ["cipher: message authentication failed"] });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `${tls ? "https" : "http"}://127.0.0.1:${server.address().port}`,
    calls,
    /** Every token it issued, so a test can look for them where they must never be. */
    issued,
    rotate: () => versions.push(randomBytes(32)),
    /** Renewals answered 403 from now on (or again allowed). */
    refuseRenewals: (refuse = true) => {
      refusingRenewals = refuse;
    },
    /** Every transit call answered 403 from now on (or again allowed), whatever the token. */
    refuseTransit: (refuse = true) => {
      refusingTransit = refuse;
    },
    /** Every token it issued revoked. */
    revokeAll: () => tokens.clear(),
    close: () => new Promise((resolve) => server.close(() => resolve()))
  };
}
