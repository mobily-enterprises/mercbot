import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sealBytes } from "../../packages/account/src/server/vaultCrypto.js";
import { PROFILE_LIMIT, createBrowserState } from "../../packages/computer/src/server/browserState.js";
import { tempFolder } from "../support/tempFolder.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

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
    settle: async () => {},
    sealed: sealedValuesFor({ MERCBOT_VAULT_KEY: key.toString("base64") })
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

// D-47: the computer's browser runs in gVisor without Chrome's own sandbox, so its profile is the sandbox's to change, and
// what runs there may leave a link where this server reads or writes: never followed, it never leads the server to a
// file of its own (a key, its settings), to bring it back into the profile the sandbox reads, or to write over it.

/** A folder outside every profile, holding what a link in one may name: this server's own files. */
async function serverFiles(context) {
  const folder = await tempFolder(context, "mb-profile-server-");
  await mkdir(path.join(folder, "Sessions"), { recursive: true });
  await writeFile(path.join(folder, "Sessions", "settings"), "MERCBOT_VAULT_KEY=the server's own");
  await writeFile(path.join(folder, "keep"), "the server's own");
  return folder;
}

test("a snapshot follows no link the profile holds where Chrome keeps its tabs: no file of the server's comes back", async (context) => {
  const server = await serverFiles(context);
  // Each link, and the tabs that come back: the profile's own files alone, never one a link names.
  const links = {
    "a tab's file": [async (profile) => {
      await chromeTabs(profile, { Session_1: "two tabs" });
      await symlink(path.join(server, "Sessions", "settings"), path.join(profile, "Default", "Sessions", "Session_2"));
    }, { Session_1: "two tabs" }],
    "the tabs' folder": [async (profile) => {
      await mkdir(path.join(profile, "Default"), { recursive: true });
      await symlink(path.join(server, "Sessions"), path.join(profile, "Default", "Sessions"));
    }, {}],
    "the profile's Default folder": [async (profile) => symlink(server, path.join(profile, "Default")), {}]
  };
  for (const [what, [link, tabs]] of Object.entries(links)) {
    const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
    await link(machineA);
    await state.snapshot("14", { cookies: [COOKIE], profileDir: machineA, url: "https://ads.example/campaigns" });
    assert.deepEqual(await state.restore("14", machineB), { cookies: [COOKIE], url: "https://ads.example/campaigns", apps: [], botTab: null }, `a link at ${what}`);
    assert.deepEqual(await tabsIn(machineB), tabs, `a link at ${what}`);
  }
});

test("saving and bringing back a profile writes through no link it holds: the server's files it names stay as they were", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-02T09:00:00.000Z") });
  const server = await serverFiles(context);
  const { state, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  // What a save writes in the profile, and the folder a snapshot's tabs go in as it's brought back, each a link.
  await symlink(path.join(server, "keep"), path.join(machineA, ".mercbot-kept.json"));
  await symlink(path.join(server, "keep"), path.join(machineA, ".mercbot-saved-at"));
  await symlink(server, path.join(machineA, "Default"));
  assert.equal(await state.save("14", machineA, "https://ads.example/campaigns", { apps: [NOTES] }), undefined, "saved, its links taken as links");
  context.mock.timers.tick(30_000);
  // A snapshot taken later, with tabs of its own, from a profile whose Default is a folder again.
  const later = await tempFolder(context, "mb-profile-later-");
  await chromeTabs(later, { Session_9: "the sandbox's own words" });
  await state.snapshot("14", { cookies: [COOKIE], profileDir: later, url: "https://ads.example/campaigns" });

  // The later snapshot's tabs, cookies, page and (no) apps come back.
  assert.deepEqual(await state.restore("14", machineB), { cookies: [COOKIE], url: "https://ads.example/campaigns", apps: [], botTab: null });
  assert.deepEqual(await tabsIn(machineB), { Session_9: "the sandbox's own words" });

  assert.equal(await readFile(path.join(server, "keep"), "utf8"), "the server's own");
  assert.deepEqual(await readdir(path.join(server, "Sessions")), ["settings"], "nothing went in the server's folder, nor out of it");
  assert.equal(await readFile(path.join(server, "Sessions", "settings"), "utf8"), "MERCBOT_VAULT_KEY=the server's own");
});

// D-19: a profile is archived and sealed in this server's memory as it's saved, and the sandbox decides what's in it. A
// used profile, without the caches and service workers left out, is some tens of MB; past PROFILE_LIMIT (256 MB) its
// archive is refused as it's made, the log says so, and the profile saved before stays the one brought back. A sparse
// file stands in for a big one, taking no room on the disk.
test("a profile past the most a save archives isn't saved: the log says so, and the one saved before is brought back", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-02T09:00:00.000Z") });
  const warnings = context.mock.method(console, "warn", () => {});
  const { state, saved, volume, machines: [machineA, machineB] } = await savedBrowser(context, ["a", "b"]);
  await chromeProfile(machineA, { scripts: false });
  await state.save("14", machineA, "https://ads.example/campaigns");
  const before = { row: saved.row, files: await readdir(volume) };
  context.mock.timers.tick(30_000);
  await writeFile(path.join(machineA, "Default", "IndexedDB"), "a site's data");
  await truncate(path.join(machineA, "Default", "IndexedDB"), PROFILE_LIMIT + 1024 ** 2);

  await state.save("14", machineA, "https://ads.example/reports");

  assert.deepEqual({ row: saved.row, files: await readdir(volume) }, before, "the profile saved before is the one kept");
  assert.deepEqual(warnings.mock.calls.map((call) => call.arguments.join(" ")), [
    "Computer 14's browser profile is bigger than 256 MB, the most Mercbot saves of one: it isn't saved, and the one saved before stays."
  ]);
  await state.restore("14", machineB);
  assert.equal(await readFile(path.join(machineB, "Default", "Preferences"), "utf8"), "{\"profile\":{\"name\":\"Bot 14\"}}");
  assert.equal(existsSync(path.join(machineB, "Default", "IndexedDB")), false);
  assert.equal(PROFILE_LIMIT, 256 * 1024 ** 2);
});

// D-19, D16: a Reset forgets the saved browser where the computer runs (its record and files go, and that server's own
// profile). Another machine that ran the computer before still has its copy of a profile it saved or brought back,
// which a later wake there would start Chrome from: the sign-ins the Reset took away came back. Its copy goes too, whether
// no record is left or one a sign-in made since (the sign-ins list alone).
test("a machine's copy of a saved profile goes once its saved browser is forgotten by a Reset, its sign-ins never back", async (context) => {
  const { state, saved, machines: [machineA, machineB, machineC] } = await savedBrowser(context, ["a", "b", "c"]);
  await chromeProfile(machineA, { scripts: false });
  await state.save("14", machineA, "https://example.com/inbox");
  await state.restore("14", machineB);
  await state.restore("14", machineC);
  assert.equal(existsSync(path.join(machineB, "Default", "Preferences")), true, "each machine has its copy");

  saved.row = null;
  assert.deepEqual(await state.restore("14", machineB), { cookies: [], url: "", apps: [], botTab: null });
  assert.deepEqual(await readdir(machineB), [], "no record left: the copy goes");

  saved.row = { signIns: [{ label: "Codex", kind: "coding", since: "2026-12-11T09:00:00.000Z" }] };
  await state.restore("14", machineC);
  assert.deepEqual(await readdir(machineC), [], "a record of sign-ins alone: the copy goes too");
});
