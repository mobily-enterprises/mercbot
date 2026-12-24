import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { registerSecurityHeaders } from "@jskit-ai/kernel/server/http";
import { loadAppConfigFromAppRoot } from "@jskit-ai/kernel/server/support";
import { tempFolder } from "../support/tempFolder.mjs";

// The enforced content policy a production server sends, from config/server.js, and the sources a copy built on
// Mercbot adds to its script-src and frame-src in config/extensions.js (contentPolicy.scriptAndFrameSources, D-266).
// Each copy's configuration is read as a server reads it as it starts (JSKIT's loadAppConfigFromAppRoot), from a
// folder of the test's own holding Mercbot's config/ with that copy's extensions.js.

const appRoot = path.resolve(import.meta.dirname, "../..");

/** The hash of the page's one inline script, its theme before the splash paints, as a content policy names it. */
async function startupScriptHash() {
  const page = await readFile(path.join(appRoot, "index.html"), "utf8");
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/gu)];
  assert.equal(scripts.length, 1, "index.html has one inline script");
  return `'sha256-${createHash("sha256").update(scripts[0][1]).digest("base64")}'`;
}

/**
 * An app folder of the test's own with Mercbot's configuration and `extensions` as its config/extensions.js.
 * @param {import("node:test").TestContext} context
 * @param {object} extensions
 */
async function copyWith(context, extensions) {
  const root = await tempFolder(context, "mercbot-content-policy-");
  await mkdir(path.join(root, "config"));
  await mkdir(path.join(root, "server/lib"), { recursive: true });
  for (const name of await readdir(path.join(appRoot, "config"))) {
    await copyFile(path.join(appRoot, "config", name), path.join(root, "config", name));
  }
  await copyFile(path.join(appRoot, "server/lib/contentPolicy.js"), path.join(root, "server/lib/contentPolicy.js"));
  await writeFile(path.join(root, "config/extensions.js"), `export default ${JSON.stringify(extensions)};\n`);
  return root;
}

/**
 * The Content-Security-Policy a production server with the configuration in `root` sends.
 * @param {import("node:test").TestContext} context
 * @param {string} root
 */
async function policyOf(context, root) {
  const app = Fastify();
  context.after(() => app.close());
  registerSecurityHeaders(app, { config: await loadAppConfigFromAppRoot({ appRoot: root }), env: { APP_ENV: "production" } });
  app.get("/", async () => "");
  return (await app.inject({ method: "GET", url: "/" })).headers["content-security-policy"];
}

/** Mercbot's own policy, with `scripts` after its script sources, `connects` after its connect sources and `frames` as
 * frame-src when given. */
async function mercbotPolicy({ scripts = "", frames = "", connects = "" } = {}) {
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${await startupScriptHash()}${scripts}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self'${connects}`,
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(frames ? [`frame-src ${frames}`] : []),
    "frame-ancestors 'self'"
  ].join("; ");
}

test("with nothing extending it, the enforced content policy is exactly Mercbot's own", async (context) => {
  assert.equal(await policyOf(context, appRoot), await mercbotPolicy());
  assert.equal(await policyOf(context, await copyWith(context, {})), await mercbotPolicy());
});

test("a source a copy adds is allowed in script-src and frame-src, and nowhere else", async (context) => {
  const root = await copyWith(context, { contentPolicy: { scriptAndFrameSources: ["https://challenges.cloudflare.com"] } });
  assert.equal(
    await policyOf(context, root),
    await mercbotPolicy({ scripts: " https://challenges.cloudflare.com", frames: "'self' https://challenges.cloudflare.com" })
  );
});

test("a source that isn't an https origin stops the start, saying how to write one", async (context) => {
  for (const source of [
    "http://challenges.cloudflare.com",
    "*",
    "https://*.cloudflare.com",
    "'unsafe-inline'",
    "'unsafe-eval'",
    "https:",
    "https://challenges.cloudflare.com/turnstile/",
    "https://user:secret@challenges.cloudflare.com",
    // A host with a policy's separators in it would split the header: a directive (";") or a policy (",") of its own.
    "https://challenges.cloudflare.com;sandbox",
    "https://challenges.cloudflare.com,script-src"
  ]) {
    const root = await copyWith(context, { contentPolicy: { scriptAndFrameSources: [source] } });
    await assert.rejects(loadAppConfigFromAppRoot({ appRoot: root }), {
      message:
        `config/extensions.js contentPolicy.scriptAndFrameSources can't hold ${JSON.stringify(source)}: give each source as an ` +
        "https origin and nothing more, such as \"https://challenges.cloudflare.com\" (no path, wildcard or keyword such as " +
        "'unsafe-inline')."
    }, source);
  }
});

test("sources that aren't a list stop the start, saying what to give", async (context) => {
  const root = await copyWith(context, { contentPolicy: { scriptAndFrameSources: "https://challenges.cloudflare.com" } });
  await assert.rejects(loadAppConfigFromAppRoot({ appRoot: root }), {
    message: "config/extensions.js contentPolicy.scriptAndFrameSources must be a list of https origins, such as [\"https://challenges.cloudflare.com\"]."
  });
});

test("a connect source a copy adds is allowed in connect-src, and nowhere else", async (context) => {
  const root = await copyWith(context, { contentPolicy: { scriptAndFrameSources: [], connectSources: ["https://api.example.com"] } });
  assert.equal(await policyOf(context, root), await mercbotPolicy({ connects: " https://api.example.com" }));
});

test("a connect source that isn't an https origin stops the start, naming it and saying how to write one", async (context) => {
  for (const source of ["http://api.example.com", "*", "https://*.example.com", "https://api.example.com/v1", "'self'"]) {
    const root = await copyWith(context, { contentPolicy: { scriptAndFrameSources: [], connectSources: [source] } });
    await assert.rejects(loadAppConfigFromAppRoot({ appRoot: root }), {
      message:
        `config/extensions.js contentPolicy.connectSources can't hold ${JSON.stringify(source)}: give each source as an ` +
        "https origin and nothing more, such as \"https://api.example.com\" (no path, wildcard or keyword such as " +
        "'unsafe-inline')."
    }, source);
  }
});

test("connect sources that aren't a list stop the start, saying what to give", async (context) => {
  const root = await copyWith(context, { contentPolicy: { scriptAndFrameSources: [], connectSources: "https://api.example.com" } });
  await assert.rejects(loadAppConfigFromAppRoot({ appRoot: root }), {
    message: "config/extensions.js contentPolicy.connectSources must be a list of https origins, such as [\"https://api.example.com\"]."
  });
});
