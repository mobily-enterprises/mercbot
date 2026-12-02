import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
 * A computer's saved browser, with its record as the computers' records keep it (chat_browser_state), its volume
 * folder, its vault key, and a machine of its own for each `name`.
 */
async function savedBrowser(context, names) {
  const folders = await Promise.all(["volume", ...names].map((name) => mkdtemp(path.join(os.tmpdir(), `mb-profile-${name}-`))));
  context.after(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));
  const [volume, ...machines] = folders;
  const saved = { row: null, writes: 0 };
  const records = {
    saveBrowser: async (_computerId, changes) => {
      saved.writes += 1;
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
  const { state, saved, volume, key, machines: [machine] } = await savedBrowser(context, ["b"]);
  // Archived as profiles were until 28 Nov, by `tar --zstd` with the zstd program (tests/support/profileTarZstd.tar.zst):
  // the registrations kept, their scripts left out. It opens with Node's own zstd.
  const sealed = sealBytes(await readFile(new URL("../support/profileTarZstd.tar.zst", import.meta.url)), key);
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

// D-19 (28 Nov): Chrome reopens the tabs and windows its profile had open (`Default/Sessions`). They're saved with the
// profile, and while the computer is awake they're snapshotted every 30 seconds with its cookies, so a server that dies
// without putting the computer away loses at most that much of them. Waking brings back the newest.

const COOKIE = { name: "session", value: "signed-in", domain: "ads.example", path: "/" };

/** Chrome's record of the open tabs in a profile, as it rewrites it: these files and no others. */
async function chromeTabs(folder, files) {
  const sessions = path.join(folder, "Default", "Sessions");
  await rm(sessions, { recursive: true, force: true });
  await mkdir(sessions, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(sessions, name), text);
}

/** The record of open tabs in a profile, each file's text by its name. */
async function tabsIn(folder) {
  const sessions = path.join(folder, "Default", "Sessions");
  const names = existsSync(sessions) ? (await readdir(sessions)).toSorted() : [];
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await readFile(path.join(sessions, name), "utf8")])));
}

test("open tabs snapshotted after the profile was saved come back in place of the profile's own", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-28T09:00:00.000Z") });
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeTabs(machineA, { Session_1: "two tabs" });
  await state.save("14", machineA, "https://ads.example/campaigns");
  context.mock.timers.tick(30_000);
  // Chrome moves on to a new record of its tabs, and the server dies after its next snapshot.
  await chromeTabs(machineA, { Session_2: "six tabs in two windows", Tabs_2: "their tab strips" });
  await state.snapshot("14", { cookies: [COOKIE], profileDir: machineA, url: "https://ads.example/reports" });

  const restored = await state.restore("14", machineB);

  assert.deepEqual(await tabsIn(machineB), { Session_2: "six tabs in two windows", Tabs_2: "their tab strips" });
  assert.deepEqual(restored, { cookies: [COOKIE], url: "https://ads.example/reports", apps: [], botTab: null });
});

test("open tabs snapshotted before the profile was saved leave the profile's own in place", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-28T09:00:00.000Z") });
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeTabs(machineA, { Session_1: "two tabs" });
  await state.snapshot("14", { cookies: [COOKIE], profileDir: machineA, url: "https://ads.example/campaigns" });
  context.mock.timers.tick(10_000);
  await chromeTabs(machineA, { Session_2: "three tabs" });
  await state.save("14", machineA, "https://ads.example/reports");

  const restored = await state.restore("14", machineB);

  assert.deepEqual(await tabsIn(machineB), { Session_2: "three tabs" });
  assert.deepEqual(restored, { cookies: [], url: "https://ads.example/reports", apps: [], botTab: null });
});

test("a snapshot taken before snapshots held tabs brings back its cookies, and the profile's tabs stay", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-28T09:00:00.000Z") });
  const { state, saved, volume, key, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeTabs(machineA, { Session_1: "two tabs" });
  await state.save("14", machineA, "https://ads.example/campaigns");
  // A snapshot as they were written until 28 Nov: the cookies alone.
  const sealed = sealBytes(Buffer.from(JSON.stringify([COOKIE])), key);
  await writeFile(path.join(volume, "cookies.sealed"), sealed);
  saved.row = { ...saved.row, cookiesSha256: createHash("sha256").update(sealed).digest("hex"), cookiesSavedAt: "2026-11-28T09:00:30.000Z" };

  const restored = await state.restore("14", machineB);

  assert.deepEqual(await tabsIn(machineB), { Session_1: "two tabs" });
  assert.deepEqual(restored.cookies, [COOKIE]);
});

test("a snapshot holding what the last one held isn't written again", async (context) => {
  const { state, saved, machines: [machine] } = await savedBrowser(context, ["a"]);
  await chromeTabs(machine, { Session_1: "two tabs" });
  const taken = { cookies: [COOKIE], profileDir: machine, url: "https://ads.example/campaigns" };
  const held = await state.snapshot("14", taken);
  assert.equal(await state.snapshot("14", { ...taken, last: held }), held);
  await chromeTabs(machine, { Session_2: "three tabs" });
  await state.snapshot("14", { ...taken, last: held });

  assert.equal(saved.writes, 2, "the first snapshot, and the one after the tabs changed");
});

// D-181 (30 Nov): the office apps a computer's desktop had open, each with its file, are kept with its saved browser
// when it's put away, and in its 30-second snapshot while it's awake, so a wake on any machine opens them again.

const NOTES = Object.freeze({ app: "word", file: "/files/chat/notes.docx" });
const BUDGET = Object.freeze({ app: "sheet", file: "/files/chat/budget.xlsx" });

test("the office apps a computer had open come back with its profile on another machine", async (context) => {
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeProfile(machineA, { scripts: false });
  await state.save("14", machineA, "https://ads.example/campaigns", { apps: [BUDGET, NOTES] });

  const restored = await state.restore("14", machineB);

  assert.deepEqual(restored.apps, [BUDGET, NOTES]);
});

test("office apps snapshotted after the profile was saved come back in place of the profile's", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T09:00:00.000Z") });
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeTabs(machineA, { Session_1: "two tabs" });
  await state.save("14", machineA, "https://ads.example/campaigns", { apps: [NOTES] });
  context.mock.timers.tick(30_000);
  // The person opens the budget too, and the server dies after its next snapshot.
  await state.snapshot("14", { cookies: [COOKIE], profileDir: machineA, url: "https://ads.example/campaigns", kept: { apps: [NOTES, BUDGET] } });

  const restored = await state.restore("14", machineB);

  assert.deepEqual(restored.apps, [NOTES, BUDGET]);
});

// D-182 (30 Nov): which tab was the bot's, by its last pages, is kept with its saved browser the same way, so a wake
// takes that tab as the bot's again.
const BOT_TAB = Object.freeze(["https://ads.example/", "https://ads.example/campaigns"]);

test("which tab was the bot's comes back with its profile on another machine", async (context) => {
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeProfile(machineA, { scripts: false });
  await state.save("14", machineA, "https://ads.example/campaigns", { botTab: BOT_TAB });

  const restored = await state.restore("14", machineB);

  assert.deepEqual(restored.botTab, BOT_TAB);
});

test("the bot's tab snapshotted after the profile was saved comes back in place of the profile's", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T09:00:00.000Z") });
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeTabs(machineA, { Session_1: "two tabs" });
  await state.save("14", machineA, "https://ads.example/campaigns", { botTab: BOT_TAB });
  context.mock.timers.tick(30_000);
  // The bot goes on to the reports, and the server dies after its next snapshot.
  const now = [...BOT_TAB, "https://ads.example/reports"];
  await state.snapshot("14", { cookies: [COOKIE], profileDir: machineA, url: "https://ads.example/reports", kept: { botTab: now } });

  const restored = await state.restore("14", machineB);

  assert.deepEqual(restored.botTab, now);
});
