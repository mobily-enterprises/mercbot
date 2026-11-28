import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sealBytes } from "../../packages/account/src/server/vaultCrypto.js";
import { createBrowserState } from "../../packages/computer/src/server/browserState.js";

// D-19: a saved profile is one Chrome starts from on any machine. Chrome's record of its registered service workers
// (`Default/Service Worker/Database`), kept without their scripts (`ScriptCache`), left Stagehand's extension worker
// registered with no script on 28 Nov, and Chrome never started it: the two are left out together, both when a
// profile is saved and when one is brought back.

/**
 * A computer's saved browser, with its record as the computers' records keep it (bot_browser_state), its volume
 * folder, its vault key, and a machine of its own for each `name`.
 */
async function savedBrowser(context, names) {
  const folders = await Promise.all(["volume", ...names].map((name) => mkdtemp(path.join(os.tmpdir(), `mb-profile-${name}-`))));
  context.after(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
  const [volume, ...machines] = folders;
  const saved = { row: null };
  const records = {
    saveBrowser: async (_computerId, changes) => {
      const before = saved.row;
      saved.row = { ...saved.row, ...changes };
      return { before, saved: saved.row };
    },
    savedBrowser: async () => saved.row
  };
  const key = randomBytes(32);
  const state = createBrowserState({
    records,
    env: { MERCBOT_VAULT_KEY: key.toString("base64") },
    folderOf: async () => volume,
    settle: async () => {}
  });
  return { state, saved, volume, key, machines };
}

/** A profile as Chrome leaves it: its preferences, and a service worker registered in `Database` with `scripts`. */
async function chromeProfile(folder, { scripts }) {
  const workers = path.join(folder, "Default", "Service Worker");
  await mkdir(path.join(workers, "Database"), { recursive: true });
  await writeFile(path.join(workers, "Database", "x"), "jilgejcdoindflonkcdhagelcfnicnbk 1.3.0");
  if (scripts) {
    await mkdir(path.join(workers, "ScriptCache"), { recursive: true });
    await writeFile(path.join(workers, "ScriptCache", "y"), "the extension's worker script");
  }
  await writeFile(path.join(folder, "Default", "Preferences"), "{\"profile\":{\"name\":\"Bot 14\"}}");
}

test("a browser profile comes back on another machine without Chrome's service workers, registrations and scripts alike", async (context) => {
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeProfile(machineA, { scripts: true });

  await state.save("14", machineA, "https://example.com/inbox");
  await state.restore("14", machineB);

  assert.equal(await readFile(path.join(machineB, "Default", "Preferences"), "utf8"), "{\"profile\":{\"name\":\"Bot 14\"}}", "the profile is back");
  assert.equal(existsSync(path.join(machineB, "Default", "Service Worker")), false, "no service worker is kept, registered or not");
});

test("a profile saved with Chrome's service-worker registrations comes back without them", async (context) => {
  const { state, saved, volume, key, machines: [old, machine] } = await savedBrowser(context, ["old", "b"]);
  // Archived as profiles were until 28 Nov: the registrations kept, their scripts left out.
  await chromeProfile(old, { scripts: false });
  const sealed = sealBytes(execFileSync("tar", ["--zstd", "-cf", "-", "-C", old, "."]), key);
  await writeFile(path.join(volume, "profile-1-old.sealed"), sealed);
  saved.row = {
    profileFile: "profile-1-old.sealed",
    profileSha256: createHash("sha256").update(sealed).digest("hex"),
    profileBytes: sealed.length,
    profileSavedAt: "2026-11-23T09:00:00.000Z",
    url: ""
  };

  await state.restore("14", machine);

  assert.equal(await readFile(path.join(machine, "Default", "Preferences"), "utf8"), "{\"profile\":{\"name\":\"Bot 14\"}}", "the profile is back");
  assert.equal(existsSync(path.join(machine, "Default", "Service Worker")), false, "the registrations without their scripts aren't brought back");
});
