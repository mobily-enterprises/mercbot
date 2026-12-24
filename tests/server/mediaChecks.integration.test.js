import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants as fsConstants, existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createMediaGuard } from "../../packages/account/src/server/mediaCheck.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { PICTURE } from "../support/browser.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { withinOrFail } from "../support/within.mjs";

// What a copy that checks pictures and videos checks afterwards (D-90): the screenshots a bot's reply shows and the files
// bots save wait in media_checks, every server takes a batch of the due ones in turn (D-15), a blocked file is removed,
// and one that can't be checked now waits, longer each time. Without a checker nothing is queued. A copy whose own
// review judges a file later removes it by the item its check gave (`remove`).

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom", "latin1"), Buffer.alloc(4), Buffer.from("isommp41", "latin1"), Buffer.alloc(600)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("JFIF", "latin1"), Buffer.alloc(600)]);

/** A home `name` of the test database's first user, and a mounted files volume, both gone after the test. */
async function mediaHome(context, name) {
  const knex = await connectTestDatabase();
  const [userId] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  assert.ok(userId, "the test database needs a user");
  const slug = name.toLowerCase().replace(/ /gu, "-");
  const [made] = await knex("workspaces")
    .insert({ slug: `${slug}-${randomBytes(5).toString("hex")}`, name, owner_user_id: userId, is_personal: false })
    .returning("id");
  const home = String(made.id);
  const volume = await fs.mkdtemp(path.join(os.tmpdir(), `mercbot-${slug}-`));
  await fs.writeFile(path.join(volume, ".mercbot-files"), "");
  context.after(async () => {
    await knex("media_checks").where({ workspace_id: home }).del();
    await knex("workspaces").where({ id: home }).del();
    await knex.destroy();
    await fs.rm(volume, { recursive: true, force: true });
  });
  return { knex, userId, home, volume };
}

test("screenshots and the pictures and videos bots save are checked afterwards, a batch at a time, through the database", async (context) => {
  const { knex, userId, home, volume } = await mediaHome(context, "Media");
  const { resources, systemContext } = (await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS })).features["mercbot.files"];
  // The homes whose files were settled, newest last.
  const settled = [];
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async (homeId) => settled.push(String(homeId)), explain: async () => {} });
  // Bot 41 in a private chat, 5, where it's seat 52 (chat_bots): what it saves is the chat's (D13). media_checks keeps
  // the seat loosely, so no chat row is needed.
  const place = store.placeFor({ homeId: home, chatId: "5", chatKind: "private", botId: "41" });
  await store.prepare(place);
  const save = async (name, data) => {
    const real = await store.resolve(place, `/files/chat/${name}`);
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, data);
    return real;
  };
  const turn = (paths) => ({ place, paths: paths.map((name) => `/files/chat/${name}`), workspaceId: home, userId, chatBotId: "52" });
  const rows = () => knex("media_checks").where({ workspace_id: home }).orderBy("id")
    .select("*", knex.raw("round(extract(epoch from check_after - now()))::int as wait"));
  const due = () => knex("media_checks").where({ workspace_id: home }).update({ check_after: knex.raw("now() - interval '1 second'") });

  // The copy's checker: each file's verdict by its path (allowed by default), or a failure; `pause` holds a check.
  let verdicts = {};
  let pause = null;
  const asked = [];
  const copy = {
    async check(item) {
      asked.push(item);
      if (pause) await pause(item);
      const answer = verdicts[item.path] ?? { verdict: "allow" };
      if (answer instanceof Error) throw answer;
      return answer;
    },
    checkText: async () => ({ verdict: "allow" })
  };
  // The database's time each row was taken, read in the transaction that took it (its now(), which the lease counts
  // from), by the row's path: a lease is then read whole, however long its check took to start.
  const takenAt = new Map();
  const mediaChecks = Object.freeze({
    ...resources.mediaChecks,
    async claim(query, options) {
      const taken = await resources.mediaChecks.claim(query, options);
      const [{ at }] = (await options.trx.raw("select now()::text as at")).rows;
      for (const row of taken) takenAt.set(row.path, at);
      return taken;
    }
  });
  // Chat 5 has no row here, so the lines a removed file leaves in its chat go to a stand-in (the last test reads a real
  // chat's line).
  const chatLines = { messages: { appendLines: async (lines) => lines }, chats: { peopleOf: async () => new Map() } };
  const quiet = { publish: async () => {}, publishMany: async () => {} };
  const server = () => createMediaChecks({ guard: createMediaGuard(copy), mediaChecks, systemContext, store, records: chatLines, notices: quiet });
  const checks = server();
  const cat = await save("cat.png", PICTURE);
  const dog = await save("dog.mp4", MP4);
  await save("notes.txt", "Tuesday's minutes");

  await context.test("without a checker nothing is queued, and a sweep reads nothing", async () => {
    const none = createMediaChecks({ guard: createMediaGuard(null), mediaChecks: resources.mediaChecks, systemContext, store, records: null, notices: null });
    const statements = await statementsDuring(knex, async () => {
      await none.filesLater(turn(["cat.png", "dog.mp4"]));
      await none.screenshotLater({ computerId: "5", name: `5-${"a".repeat(16)}.jpg`, workspaceId: home });
      assert.equal(await none.sweep(), 0);
      none.startSweeping();
      none.stop();
    }, /media_checks/u);
    assert.deepEqual(statements, []);
    assert.equal(none.on, false);
  });

  await context.test("a turn's saved pictures and videos are queued, in one statement, with whose they are; other files aren't", async () => {
    const statements = await statementsDuring(knex, () => checks.filesLater(turn(["cat.png", "notes.txt", "dog.mp4", "gone.png", "cat.png"])), /media_checks/u);
    assert.equal(statements.length, 1);
    const queued = await rows();
    assert.deepEqual(queued.map((row) => [row.origin, row.path, String(row.chat_bot_id), String(row.user_id), String(row.conversation_id), row.attempts]), [
      ["saved_file", "/files/chat/cat.png", "52", userId, "5", 0],
      ["saved_file", "/files/chat/dog.mp4", "52", userId, "5", 0]
    ]);
    assert.deepEqual(queued[0].place, place);
    assert.deepEqual(queued.map((row) => row.wait), [0, 0], "each may be taken at once");
  });

  await context.test("a sweep checks what's due: a blocked file is removed, an allowed one kept, and both rows go", async (t) => {
    verdicts = { "/files/chat/cat.png": { verdict: "block", ref: "check-1" } };
    const said = t.mock.method(console, "info", () => {});
    assert.equal(await checks.sweep(), 2);
    assert.equal(existsSync(cat), false, "the blocked picture is gone");
    assert.deepEqual(await fs.readFile(dog), MP4, "the allowed video stays");
    assert.deepEqual(await rows(), []);
    // A batch's files are checked at once, so the checker is asked in whichever order they are read: compared by path.
    const byPath = (a, b) => a.path.localeCompare(b.path);
    assert.deepEqual([...asked].sort(byPath).map((item) => [item.origin, item.path, item.mime, item.workspaceId, item.userId, item.botId, item.conversationId, item.ip]), [
      ["saved_file", "/files/chat/cat.png", "image/png", home, userId, "41", "5", null],
      ["saved_file", "/files/chat/dog.mp4", "video/mp4", home, userId, "41", "5", null]
    ]);
    for (const item of asked) assert.deepEqual(item.place, place, "each with the place its row kept");
    assert.deepEqual(asked.find((item) => item.path === "/files/chat/cat.png").bytes, PICTURE);
    assert.equal(said.mock.calls[0].arguments[0], `A file /files/chat/cat.png (home ${home}) was removed: its check blocked it (check-1).`);
  });

  await context.test("a blocked file in a private chat's wider folders goes too, though its bot only reads there", async (t) => {
    t.mock.method(console, "info", () => {});
    // Another chat's run wrote it in the bot's folder while this chat's ran, so this run's changes name it. Its real
    // path is read as a reading does, which this place may.
    const real = await store.resolve(place, "/files/bot/Clips/wide.png", { reading: true });
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, PICTURE);
    await assert.rejects(store.existingFile(place, "/files/bot/Clips/wide.png", { writing: true }), { code: "files_wider_needs_card" });
    await checks.filesLater({ place, paths: ["/files/bot/Clips/wide.png"], workspaceId: home, userId, chatBotId: "52" });
    verdicts = { "/files/bot/Clips/wide.png": { verdict: "block" } };
    assert.equal(await checks.sweep(), 1);
    assert.equal(existsSync(real), false);
    assert.deepEqual(await rows(), []);
  });

  await context.test("a sweep's statements follow its batch, not its rows", async (t) => {
    t.mock.method(console, "info", () => {});
    /** The media_checks statements of a sweep of `count` new pictures, `blocked` of them blocked. */
    const sweepOf = async (count, blocked) => {
      const names = Array.from({ length: count }, (_, at) => `many-${count}-${at}.png`);
      for (const name of names) await save(name, PICTURE);
      await checks.filesLater(turn(names));
      verdicts = Object.fromEntries(names.slice(0, blocked).map((name) => [`/files/chat/${name}`, { verdict: "block" }]));
      const statements = await statementsDuring(knex, async () => assert.equal(await checks.sweep(), count), /media_checks/u);
      assert.deepEqual(await rows(), []);
      return statements.length;
    };
    const two = await sweepOf(2, 1);
    const eight = await sweepOf(8, 4);
    assert.equal(eight, two, `two rows took ${two} statements, eight took ${eight}`);
  });

  await context.test("a file that can't be checked now stays, and waits longer each time it can't", async (t) => {
    t.mock.method(console, "warn", () => {});
    const fox = await save("fox.png", PICTURE);
    await checks.filesLater(turn(["fox.png"]));
    verdicts = { "/files/chat/fox.png": { verdict: "unavailable" } };
    assert.equal(await checks.sweep(), 1);
    let [waiting] = await rows();
    assert.deepEqual([waiting.attempts, waiting.wait], [1, 60]);
    assert.equal(await checks.sweep(), 0, "not before its time");
    await due();
    verdicts = { "/files/chat/fox.png": new Error("the checker is down") };
    assert.equal(await checks.sweep(), 1);
    [waiting] = await rows();
    assert.deepEqual([waiting.attempts, waiting.wait], [2, 120]);
    assert.ok(existsSync(fox), "it stays while it waits");
    await due();
    verdicts = {};
    assert.equal(await checks.sweep(), 1);
    assert.deepEqual(await rows(), []);
    assert.ok(existsSync(fox));
  });

  await context.test("a screenshot a reply shows is queued after it's written, checked 30 seconds later, and removed when blocked", async () => {
    const name = "5-0123456789abcdef.jpg";
    const shot = path.join(volume, "rooms", "5", "screenshots", name);
    await fs.mkdir(path.dirname(shot), { recursive: true });
    await fs.writeFile(shot, JPEG);
    // Chat 5's computer is its chat's (D-197).
    await checks.screenshotLater({ computerId: "5", name, workspaceId: home, userId });
    const [queued] = await rows();
    assert.deepEqual([queued.origin, queued.path, queued.chat_bot_id, String(queued.conversation_id), queued.place, queued.wait], ["screenshot", name, null, "5", null, 30]);
    assert.equal(await checks.sweep(), 0, "not before its 30 seconds");
    await due();
    verdicts = { [name]: { verdict: "block" } };
    assert.equal(await checks.sweep(), 1);
    assert.equal(existsSync(shot), false);
    assert.deepEqual([asked.at(-1).mime, asked.at(-1).conversationId, asked.at(-1).place], ["image/jpeg", "5", null]);
    assert.deepEqual(await rows(), []);
    // One that's gone by its time just leaves the queue, unchecked.
    await checks.screenshotLater({ computerId: "5", name: `5-${"f".repeat(16)}.jpg`, workspaceId: home });
    await due();
    const before = asked.length;
    assert.equal(await checks.sweep(), 1);
    assert.equal(asked.length, before);
    assert.deepEqual(await rows(), []);
  });

  await context.test("a copy removes a file it allowed when its own review judges it later, by the item its check gave", async () => {
    const computers = [];
    const watched = {
      ...store,
      async settleComputer(id) {
        computers.push(String(id));
        await store.settleComputer(id);
      }
    };
    const later = createMediaChecks({ guard: createMediaGuard(copy), mediaChecks: resources.mediaChecks, systemContext, store: watched, records: null, notices: null });
    // What a checker keeps of an item and gives back: JSON, without the file.
    const kept = ({ origin, place: where = null, path: virtualPath, conversationId = null, workspaceId }) =>
      JSON.parse(JSON.stringify({ origin, place: where, path: virtualPath, conversationId, workspaceId }));
    // The file is put there as its upload did; its real path is read as a reading does, which every place may.
    const write = async (where, virtualPath) => {
      const real = await store.resolve(where, virtualPath, { reading: true });
      await fs.mkdir(path.dirname(real), { recursive: true });
      await fs.writeFile(real, PICTURE);
      return real;
    };

    // An upload, from each place an upload route writes to: a chat's (its own folder, or, as a person may, its bot's),
    // the bot's own (its Knowledge files) and the home's. The route's place is widened (D13), which a checker's copy of
    // it isn't: removing widens it again, so a blocked upload goes from a private chat's wider folders too.
    for (const [where, virtualPath] of [
      [place, "/files/chat/Uploads/late.png"],
      [place, "/files/bot/Uploads/wide.png"],
      [store.botPlace({ homeId: home, botId: "41" }), "/files/bot/Uploads/group.png"],
      [store.homePlace(home), "/files/shared/Uploads/team.png"]
    ]) {
      await store.prepare(where);
      const real = await write(where, virtualPath);
      const item = kept({ origin: "upload", place: where, path: virtualPath, workspaceId: home });
      settled.length = 0;
      assert.equal(await later.remove(item), "removed", virtualPath);
      assert.equal(existsSync(real), false);
      assert.deepEqual(settled, [home], "the home's files are settled");
      assert.equal(await later.remove(item), "gone", "a file no longer there is gone");
    }

    // A saved file, by the item the sweep's check gave, with the place its row kept.
    const late = await save("late.png", PICTURE);
    await checks.filesLater(turn(["late.png"]));
    verdicts = {};
    assert.equal(await checks.sweep(), 1);
    assert.ok(existsSync(late), "allowed, it's kept");
    const checked = kept(asked.findLast((item) => item.path === "/files/chat/late.png"));
    assert.deepEqual(checked, { origin: "saved_file", place: { ...place }, path: "/files/chat/late.png", conversationId: "5", workspaceId: home });
    assert.equal(await later.remove(checked), "removed");
    assert.equal(existsSync(late), false);
    assert.equal(await later.remove(checked), "gone");

    // A screenshot: its name and its computer (its chat's id).
    const name = `5-${"c".repeat(16)}.jpg`;
    const shot = path.join(volume, "rooms", "5", "screenshots", name);
    await fs.mkdir(path.dirname(shot), { recursive: true });
    await fs.writeFile(shot, JPEG);
    const screenshot = kept({ origin: "screenshot", path: name, conversationId: "5", workspaceId: home });
    assert.equal(await later.remove(screenshot), "removed");
    assert.equal(existsSync(shot), false);
    assert.deepEqual(computers, ["5"], "the computer's files are settled");
    assert.equal(await later.remove(screenshot), "gone");
    // Every other origin's file isn't kept where Mercbot removes it: nothing is done.
    const stays = await save("stays.png", PICTURE);
    for (const origin of ["vault_photo", "profile_picture", "picture"]) {
      assert.equal(await later.remove(kept({ origin, place, path: "/files/chat/stays.png", workspaceId: home })), "not_kept_here", origin);
    }
    assert.ok(existsSync(stays));

    // A path outside its place, even through a linked folder, a place in another home or none, and a name that isn't a
    // screenshot's are refused, and nothing is removed. A link itself is no file kept there.
    const outside = path.join(volume, "outside.png");
    await fs.writeFile(outside, PICTURE);
    await fs.symlink(outside, await store.resolve(place, "/files/chat/link.png"));
    await fs.symlink(volume, await store.resolve(place, "/files/chat/linked"));
    const refusal = (item) => later.remove(item).then((answer) => answer, (error) => [error.statusCode, error.code]);
    assert.equal(await refusal(kept({ origin: "upload", place, path: "/files/chat/link.png", workspaceId: home })), "gone");
    for (const virtualPath of ["/files/chat/../../../outside.png", "/outside.png", "/files/chat/linked/outside.png", "../outside.png"]) {
      assert.deepEqual(await refusal(kept({ origin: "upload", place, path: virtualPath, workspaceId: home })), [400, "files_path_outside"], virtualPath);
    }
    assert.deepEqual(await refusal(kept({ origin: "saved_file", place: null, path: "/files/chat/stays.png", workspaceId: home })), [400, "media_place_invalid"]);
    assert.deepEqual(await refusal(kept({ origin: "upload", place, path: "/files/chat/stays.png", workspaceId: `${home}0` })), [400, "media_place_invalid"]);
    for (const [badName, computer] of [["../outside.png", "5"], [`5-${"c".repeat(15)}.jpg`, "5"], [name, "../5"], [name, null]]) {
      assert.deepEqual(await refusal(kept({ origin: "screenshot", path: badName, conversationId: computer, workspaceId: home })), [400, "media_screenshot_invalid"], `${badName} on ${computer}`);
    }
    assert.ok(existsSync(outside) && existsSync(stays));
    // The links themselves go (their own paths, as a reading gives them): a write through one that leads outside is refused.
    for (const link of ["/files/chat/link.png", "/files/chat/linked"]) await fs.unlink(await store.resolve(place, link, { reading: true }));
  });

  await context.test("a picture or video too big to check isn't kept", async (t) => {
    const warned = t.mock.method(console, "warn", () => {});
    const huge = await save("huge.png", PICTURE);
    await fs.truncate(huge, 101 * 1024 * 1024);
    await checks.filesLater(turn(["huge.png"]));
    await due();
    const before = asked.length;
    assert.equal(await checks.sweep(), 1);
    assert.equal(existsSync(huge), false);
    assert.equal(asked.length, before, "it isn't read whole or sent");
    assert.equal(warned.mock.calls[0].arguments[0], `A file /files/chat/huge.png (home ${home}) was removed: at 101 MB it's too big to check.`);
    assert.deepEqual(await rows(), []);
  });

  await context.test("servers take different rows, a batch each, and hold them while they check", async () => {
    // Two batches of 25 and two more: two servers take a batch each, and a third the two left.
    const names = Array.from({ length: 52 }, (_, at) => `shared-${at}.png`);
    for (const name of names) await save(name, PICTURE);
    await checks.filesLater(turn(names));
    const started = [];
    const leases = [];
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let allStarted;
    const eightStarted = new Promise((resolve) => (allStarted = resolve));
    let sixStarted;
    const six = new Promise((resolve) => (sixStarted = resolve));
    pause = async (item) => {
      started.push(item.path);
      if (started.length === 6) sixStarted();
      if (started.length === 8) allStarted();
      const [row] = await knex("media_checks").where({ workspace_id: home, path: item.path })
        .select(knex.raw("extract(epoch from check_after - ?::timestamptz)::float as lease", [takenAt.get(item.path)]));
      leases.push(row?.lease ?? null);
      await held;
    };
    // Each wait fails within seconds (withinOrFail), rather than hanging, when the servers don't share the rows as they
    // should.
    // Each server checks three of its batch at a time: six checks start while the first two hold theirs.
    const first = Promise.all([server().sweep(), server().sweep()]);
    await withinOrFail(six, "six checks starting");
    // While the first two servers hold fifty rows, a third takes only the two left.
    const third = server().sweep();
    await withinOrFail(eightStarted, "the eighth check starting");
    assert.equal(started.length, 8, "no server checks more than three at once");
    release();
    assert.deepEqual(await first, [25, 25]);
    assert.equal(await third, 2);
    pause = null;
    assert.deepEqual([...started].sort(), names.map((name) => `/files/chat/${name}`).sort(), "each row was checked once");
    assert.deepEqual(leases, names.map(() => 300), "each taken row is held for its lease");
    assert.deepEqual(await rows(), []);
  });
});

test("a file a bot saved that a later check blocks is removed, and its chat's people read a line there saying which and why", async (context) => {
  const { knex, userId, home, volume } = await mediaHome(context, "Media told");
  const { records, features } = await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS });
  const { resources, systemContext } = features["mercbot.files"];
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const [botId] = (await knex("bots").insert({ workspace_id: home, made_by: userId, name: "Snapper", color: "#1E86FC" }).returning("id")).map((row) => String(row.id));
  const chat = await seedChat(knex, { homeId: home, kind: "public", title: "Holiday", people: [userId], bots: [botId] });
  const place = store.placeFor({ homeId: home, chatId: chat.id, chatKind: "public", botId });
  await store.prepare(place);
  const save = async (name) => {
    const real = await store.resolve(place, `/files/chat/${name}`);
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, PICTURE);
    return real;
  };
  const beach = await save("beach.png");
  const kept = await save("kept.png");
  // The copy's checker blocks beach.png and allows kept.png; the chat's pages hear of new messages through notices.
  const copy = {
    check: async (item) => (item.path === "/files/chat/beach.png" ? { verdict: "block" } : { verdict: "allow" }),
    checkText: async () => ({ verdict: "allow" })
  };
  const published = [];
  const notices = { publish: async () => {}, publishMany: async (topic, list) => published.push([topic, list]) };
  const checks = createMediaChecks({ guard: createMediaGuard(copy), mediaChecks: resources.mediaChecks, systemContext, store, records, notices });
  context.after(() => checks.stop());
  context.mock.method(console, "info", () => {});

  await checks.filesLater({ place, paths: ["/files/chat/beach.png", "/files/chat/kept.png"], workspaceId: home, userId, chatBotId: chat.chatBotIds.get(botId) });
  assert.equal(await checks.sweep(), 2);
  assert.equal(existsSync(beach), false, "the blocked picture is gone");
  assert.ok(existsSync(kept), "the allowed one stays");
  const lines = await knex("messages").where({ conversation_id: chat.id }).orderBy("id").select("role", "kind", "body");
  assert.deepEqual(lines, [{ role: "system", kind: "event", body: { text: "Removed beach.png, which a bot saved here. This file can't be used." } }]);
  assert.deepEqual(published, [["bots", [{ keys: [userId], event: { type: "messages", chatId: chat.id } }]]], "the chat's people see it at once");
});

test("a file that grew past its size before it was read waits for the next sweep, unchecked", async (context) => {
  const { knex, userId, home, volume } = await mediaHome(context, "Media grew");
  const { resources, systemContext } = (await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS })).features["mercbot.files"];
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId: home, chatId: "5", chatKind: "public", botId: "41" });
  await store.prepare(place);
  const real = await store.resolve(place, "/files/chat/growing.png");
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, PICTURE);
  const asked = [];
  const guard = createMediaGuard({ check: async (item) => asked.push(item) && { verdict: "allow" }, checkText: async () => ({ verdict: "allow" }) });
  const queuing = createMediaChecks({ guard, mediaChecks: resources.mediaChecks, systemContext, store, records: null, notices: null });
  await queuing.filesLater({ place, paths: ["/files/chat/growing.png"], workspaceId: home, userId, chatBotId: "52" });
  // By its time the file is one the kernel writes as it is read (/proc/self/stat): its size says 0 bytes and reading it
  // gives more, as a file a bot's command goes on writing after its size was told.
  const growing = {
    ...store,
    existingFile: async () => ({ real: "/proc/self/stat" }),
    openFound: async () => {
      const handle = await fs.open("/proc/self/stat", "r");
      return { handle, stat: await handle.stat() };
    }
  };
  const sweeping = createMediaChecks({ guard, mediaChecks: resources.mediaChecks, systemContext, store: growing, records: null, notices: null });
  assert.equal(await sweeping.sweep(), 1);
  const waiting = await knex("media_checks").where({ workspace_id: home })
    .select("path", "attempts", knex.raw("round(extract(epoch from check_after - now()))::int as wait"));
  assert.deepEqual(waiting, [{ path: "/files/chat/growing.png", attempts: 1, wait: 60 }]);
  assert.deepEqual(asked, [], "nothing of it was sent to the checker");
  assert.deepEqual(await fs.readFile(real), PICTURE, "nor was it removed");
});

// A bot's command can swap a file it saved for a pipe (mkfifo) once the sweep found it: the sweep reads it as opened and
// checked, never waiting on a pipe nobody writes, so it ends, and the row with it, as the file is no longer there.
test("a saved file swapped for a pipe once the sweep found it ends its check as gone, without waiting on the pipe", async (context) => {
  const { knex, userId, home, volume } = await mediaHome(context, "Media pipe");
  const { resources, systemContext } = (await ownedHandles(knex, context, { "mercbot.files": FILES_OWNS })).features["mercbot.files"];
  const store = createFileStore({ root: volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  const place = store.placeFor({ homeId: home, chatId: "5", chatKind: "public", botId: "41" });
  await store.prepare(place);
  const real = await store.resolve(place, "/files/chat/beach.png");
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, PICTURE);
  const asked = [];
  const guard = createMediaGuard({ check: async (item) => asked.push(item) && { verdict: "allow" }, checkText: async () => ({ verdict: "allow" }) });
  const queuing = createMediaChecks({ guard, mediaChecks: resources.mediaChecks, systemContext, store, records: null, notices: null });
  await queuing.filesLater({ place, paths: ["/files/chat/beach.png"], workspaceId: home, userId, chatBotId: "52" });
  const swapping = {
    ...store,
    existingFile: async (...args) => {
      const found = await store.existingFile(...args);
      await fs.rm(real);
      execFileSync("mkfifo", [real]);
      return found;
    }
  };
  // Were the pipe opened to wait for a writer, it's given one once the test ends, so nothing is left waiting.
  context.after(async () => {
    const writer = await fs.open(real, fsConstants.O_WRONLY | fsConstants.O_NONBLOCK).catch(() => null);
    await writer?.close();
  });
  const sweeping = createMediaChecks({ guard, mediaChecks: resources.mediaChecks, systemContext, store: swapping, records: null, notices: null });
  assert.equal(await withinOrFail(sweeping.sweep(), "the sweep's end"), 1);
  assert.deepEqual(await knex("media_checks").where({ workspace_id: home }).pluck("path"), []);
  assert.deepEqual(asked, [], "nothing was sent to the checker");
});
