import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./freePort.mjs";

// A real OpenBao for keyKeeperOpenBao.integration.test.js. A run given a store of its own (PROVIDED_OPENBAO: its five
// settings as JSON, and its private authority's certificate when it has one, under a name the node suites' setup leaves
// alone, while it empties the settings themselves) uses it, reached as the keeper reaches it (`reaching`). Elsewhere, `bao server -dev` (in memory, unsealed, a root token the test picks) on a port of its own, set up
// as a deployment would be: AppRole, a transit engine at its own mount, the key made with derived=true, and a policy
// allowing exactly encrypt, decrypt and rewrap on that key and reading its metadata; only where the `bao` program is
// installed (the project's own, `.tools/bin/bao`, from `npm run tools:test-install`, a Workspace setup step; else one on
// PATH), and stopped by its pid when the test ends.

/** Where a run's own OpenBao store waits for this test: the five MERCBOT_OPENBAO_* settings (and the CA's), as JSON. */
export const PROVIDED_OPENBAO = "MERCBOT_TEST_OPENBAO_STORE";

/** The store this run was given (PROVIDED_OPENBAO), or null without one. */
export function providedOpenBao(env = process.env) {
  const stored = String(env[PROVIDED_OPENBAO] || "").trim();
  if (!stored) return null;
  const read = (name) => String(JSON.parse(stored)[name] || "").trim();
  const settings = {
    url: read("MERCBOT_OPENBAO_URL").replace(/\/+$/u, ""),
    roleId: read("MERCBOT_OPENBAO_ROLE_ID"),
    secretId: read("MERCBOT_OPENBAO_SECRET_ID"),
    transitMount: read("MERCBOT_OPENBAO_TRANSIT_MOUNT").replace(/^\/+|\/+$/gu, ""),
    keyName: read("MERCBOT_OPENBAO_TRANSIT_KEY")
  };
  if (!Object.values(settings).every(Boolean)) return null;
  const caCertificate = read("MERCBOT_OPENBAO_CA_CERTIFICATE").replace(/\\n/gu, "\n");
  return caCertificate ? { ...settings, caCertificate } : settings;
}

/**
 * A fetch that reaches the OpenBao of `settings` as the keeper does: trusting only its private authority when they give
 * one, else Node's own fetch.
 * @param {{ caCertificate?: string }} settings
 */
export async function reaching({ caCertificate = "" }) {
  if (!caCertificate) return fetch;
  const { Agent, fetch: undiciFetch } = await import("undici");
  const dispatcher = new Agent({ connect: { ca: caCertificate, rejectUnauthorized: true } });
  return (address, init) => undiciFetch(address, { ...init, dispatcher });
}

/** The project's own `bao` (`.tools/bin`, scripts/install-tools.sh --test-tools), else one on PATH, else null. */
export function baoProgram() {
  const tools = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../.tools/bin");
  for (const folder of [tools, ...String(process.env.PATH || "").split(path.delimiter)]) {
    const candidate = path.join(folder, "bao");
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here
    }
  }
  return null;
}

/**
 * Starts a dev-mode OpenBao and sets it up; stops it when the test ends.
 * @param {import("node:test").TestContext} context
 * @param {{ program: string, transitMount: string, keyName: string }} settings
 */
export async function startDevOpenBao(context, { program, transitMount, keyName }) {
  const rootToken = randomBytes(16).toString("hex");
  const port = await freePort();
  const home = mkdtempSync(path.join(os.tmpdir(), "dev-openbao-"));
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(program, ["server", "-dev", `-dev-root-token-id=${rootToken}`, `-dev-listen-address=127.0.0.1:${port}`], {
    env: { PATH: process.env.PATH, HOME: home, GOMAXPROCS: "2" },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000);
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  context.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(killer);
    }
    rmSync(home, { recursive: true, force: true });
  });

  // On the machine's own clock (performance.now), so a test that holds Date still keeps the bound.
  const deadline = performance.now() + 15000;
  for (;;) {
    const healthy = await fetch(`${url}/v1/sys/health`).then((response) => response.ok, () => false);
    if (healthy) break;
    if (performance.now() > deadline || child.exitCode !== null) throw new Error(`OpenBao in dev mode didn't start in 15 s: ${stderr.trim().split("\n").slice(-5).join(" | ")}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  /** One call to OpenBao's API as root: its JSON, or a throw with its status and errors. */
  async function root(method, apiPath, body) {
    const response = await fetch(`${url}/v1/${apiPath}`, {
      method,
      headers: { "x-vault-token": rootToken, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`OpenBao answered ${response.status} to ${method} ${apiPath}: ${text}`);
    return text ? JSON.parse(text) : null;
  }

  await root("POST", "sys/auth/approle", { type: "approle" });
  await root("POST", `sys/mounts/${transitMount}`, { type: "transit" });
  await root("POST", `${transitMount}/keys/${keyName}`, { derived: true });
  const policy = [
    `path "${transitMount}/encrypt/${keyName}" { capabilities = ["update"] }`,
    `path "${transitMount}/decrypt/${keyName}" { capabilities = ["update"] }`,
    `path "${transitMount}/rewrap/${keyName}" { capabilities = ["update"] }`,
    `path "${transitMount}/keys/${keyName}" { capabilities = ["read"] }`
  ].join("\n");
  await root("PUT", "sys/policies/acl/mercbot-vault", { policy });
  await root("POST", "auth/approle/role/mercbot", { token_policies: ["mercbot-vault"], token_ttl: "1h", token_max_ttl: "24h" });
  const roleId = (await root("GET", "auth/approle/role/mercbot/role-id")).data.role_id;
  const secretId = (await root("POST", "auth/approle/role/mercbot/secret-id", {})).data.secret_id;
  return {
    url,
    roleId,
    secretId,
    /** OpenBao's own key rotated: a new version, the old ones kept. */
    rotate: () => root("POST", `${transitMount}/keys/${keyName}/rotate`, {})
  };
}
