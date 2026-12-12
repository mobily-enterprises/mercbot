import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { tempFolder } from "../support/tempFolder.mjs";
import { testServerEnv, withoutOutsideSettings } from "../support/testEnv.mjs";

// `npm run develop` (bin/develop.js, server/lib/develop.js): the API server, then Vite's development server in front of
// it. Vite stopping on its own, not asked to by a signal, is the launcher failing: it says so, with Vite's exit, and
// ends with exit status 1. Vite here is a stand-in `npm` first on the launcher's PATH, which writes down how it was
// started and exits 3 at once.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("Vite stopping on its own is reported as the launcher failing, with its exit, and exit status 1", async (context) => {
  const folder = await tempFolder(context, "mercbot-develop-vite-");
  const bin = path.join(folder, "bin");
  await mkdir(bin);
  const started = path.join(folder, "vite-started");
  await writeFile(path.join(bin, "npm"), `#!/bin/sh\nprintf '%s\\n' "$*" >"${started}"\nexit 3\n`, { mode: 0o755 });
  const dataDir = path.join(folder, "data");
  await mkdir(dataDir);
  // The launcher loads .env as Mercbot's does: every setting there but the database's connection is set empty first, so
  // it takes no outside service's key from it; then the launcher's own settings go on top.
  const env = testServerEnv({
    NODE_ENV: "test",
    AUTH_LOCAL_SESSION_SECRET: "develop-test-only-session-secret",
    DB_CLIENT: "pg",
    MERCBOT_DATA_DIR: dataDir,
    MERCBOT_FILES_DIR: path.join(folder, "files"),
    JSKIT_STORAGE_FS_BASE_PATH: path.join(folder, "storage")
  });
  withoutOutsideSettings(env, path.join(ROOT, ".env"));
  Object.assign(env, { HOST: "127.0.0.1", PORT: "3999", PATH: `${bin}:${env.PATH}` });
  // Started as `npm run develop` starts it, not as one of this run's test files.
  delete env.NODE_TEST_CONTEXT;

  const launcher = spawn(process.execPath, ["bin/develop.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  launcher.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  launcher.stdout.resume();
  const status = await new Promise((resolve) => launcher.once("exit", (code, signal) => resolve(code ?? signal)));

  assert.equal(await readFile(started, "utf8"), "run dev -- --host 127.0.0.1 --port 3999 --strictPort\n", "Vite was started after the API server");
  assert.deepEqual(stderr.split("\n").filter((line) => line.startsWith("Failed to start")),
    ["Failed to start the development application: Error: Vite development server stopped unexpectedly (exit 3)."]);
  assert.equal(status, 1);
});
