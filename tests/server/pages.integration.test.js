import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { FilesError, createFileStore } from "../../packages/files/src/server/fileStore.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { pageKeyOf, readPage } from "../../packages/files/src/server/pageDocument.js";
import { createPages } from "../../packages/files/src/server/pages.js";

// Rich HTML pages (D-74) against the disposable test database: a page saved with what it shows copied
// into its folder, its versions and Restore, ticks saved into the file, the frame's signed address, the
// page opened on its own by its key, a page moved or deleted, a change made with a command, and the
// standalone copy. Every way to reach a page without the right token or key answers the same 404.
// The file connects, owns the files feature's tables and builds the pages once; each test saves pages of its own.

const SECRET_ENV = Object.freeze({ AUTH_LOCAL_SESSION_SECRET: "pages-test-secret-0123456789abcdef" });
// The picture a chat shows, and the name a page's own copy of it gets: its content's hash, then its own name.
const INVITE = "INVITE-PNG";
const INVITE_COPY = "18aa46d2b243-invite.png";
const PARTY = "<h1>Party</h1><p>Saturday at eight.</p><img src='/files/chat/Pictures/invite.png' alt='Invite'>" +
  "<ul class='checklist'><li>Cake</li><li>Candles</li></ul><script>document.title = 'ran';</script><iframe src='https://x.example'></iframe>";
// What every address of a page answers (pageHeaders.js): sandboxed, with its scripts in its viewer's frame and none
// opened on its own.
const PERMISSIONS = "accelerometer=(), bluetooth=(), camera=(), clipboard-read=(), clipboard-write=(), display-capture=(), fullscreen=(), " +
  "geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(), midi=(), payment=(), publickey-credentials-get=(), " +
  "screen-wake-lock=(), serial=(), usb=(), xr-spatial-tracking=()";
const headersOf = (scripts) => ({
  "content-security-policy": [
    "default-src 'none'", "img-src 'self' data: blob:", "media-src 'self' data: blob:", "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'", scripts ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'none'",
    "connect-src 'none'", "form-action 'none'", "frame-src 'none'", "child-src 'none'", "worker-src 'none'", "object-src 'none'",
    "manifest-src 'none'", "base-uri 'none'", scripts ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    scripts ? "sandbox allow-scripts" : "sandbox"
  ].join("; "),
  "referrer-policy": "no-referrer",
  "permissions-policy": PERMISSIONS,
  "x-content-type-options": "nosniff",
  "cache-control": "private, no-store"
});
const GONE = Object.freeze({ statusCode: 404, code: "files_page_not_found", message: "This page isn't here." });
const MOVING = Object.freeze({ statusCode: 409, code: "files_storage_moving", message: "Moving this home's files." });

const cleanup = cleanupStack({ after });
let knex;
let store;
let resources;
let systemContext;
let pages;
let userId;
let homeId;
let botId;
let other;
let place;
// The homes whose files are being moved to other storage (D-80): only reading is let through.
const moving = new Set();

async function homeWithBot(name) {
  const [home] = await knex("workspaces").insert({ slug: `${name}-${Date.now().toString(36)}`, name, owner_user_id: userId, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where("id", home.id).del());
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: home.id, name: "Paige", color: "#1E86FC" }).returning("id");
  return { homeId: String(home.id), botId: String(bot.id) };
}

before(async () => {
  knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const dir = await tempFolder(cleanup, "mercbot-pages-test-");
  userId = String((await knex("users").orderBy("id").first())?.id);
  ({ homeId, botId } = await homeWithBot("pages"));
  other = await homeWithBot("elsewhere");
  const ownStorage = async (home, { reading }) => {
    if (moving.has(String(home)) && !reading) throw new FilesError(409, "Moving this home's files.", { code: "files_storage_moving" });
    return null;
  };
  store = createFileStore({ root: "", fallback: dir, ownStorage, settle: async () => {}, explain: async () => {} });
  ({ resources, systemContext } = (await ownedHandles(knex, cleanup, { "mercbot.files": FILES_OWNS })).features["mercbot.files"]);
  pages = createPages({ store, resources, systemContext, env: SECRET_ENV, insecure: true });
  // The reply's place: a Public chat's, whose bot saves pages in /files/bot (the store needs no chat row for it).
  place = store.placeFor({ homeId, chatId: "1", chatKind: "public", botId });
  const pictures = await store.resolve(place, "/files/chat/Pictures");
  await fs.mkdir(pictures, { recursive: true });
  await fs.writeFile(path.join(pictures, "invite.png"), INVITE);
});

const inHome = (id) => ({ context: systemContext("the pages test, as a person in the home").forWorkspace(String(id)) });
const frameToken = (src) => src.split("/")[3];
const claimsOf = (token) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString());
/** A frame token whose claims are changed by `change`, kept under the original's seal. */
const forgedToken = (token, change) => `${Buffer.from(JSON.stringify(change(claimsOf(token)))).toString("base64url")}.${token.split(".")[1]}`;
const versionsOf = async (page, home = homeId) => (await pages.versions(page, inHome(home))).versions;
const gone = (work) => assert.rejects(work, GONE);

/** The party page saved as Pages/<slug>.html by the main home's bot: the page, its file, what was written and its key. */
async function savedParty(slug) {
  const saved = await pages.save({ place, title: "Party", slug, content: PARTY });
  const page = { homeId, botId, path: `/files/bot/Pages/${slug}.html`, userId };
  const real = await store.resolve(place, page.path);
  const text = await fs.readFile(real, "utf8");
  return { saved, page, real, text, key: pageKeyOf(readPage(text)), picture: `${slug}.files/${INVITE_COPY}` };
}

test("a saved page names its own copy of the chat's picture and takes out what pages never hold", async () => {
  const { saved, text, key } = await savedParty("saved");
  assert.deepEqual(saved, {
    path: "/files/bot/Pages/saved.html",
    title: "Party",
    summary: "Saturday at eight.",
    copied: 1,
    removed: [{ address: "<iframe>", why: "pages never hold it" }]
  });
  assert.match(key, /^[A-Za-z0-9_-]{16}$/u);
  assert.match(text, new RegExp(`<img src="saved\\.files/${INVITE_COPY}"`, "u"));
  assert.doesNotMatch(text, /<iframe/u);
});

// In a private chat its bot only reads /files/bot (D13): the save is refused, and nothing is written or kept.
test("a page save in a private chat is refused, and nothing is written or kept", async () => {
  const privately = store.placeFor({ homeId, chatId: "2", chatKind: "private", botId });
  const secret = "/files/bot/Pages/secret.html";
  await assert.rejects(pages.save({ place: privately, title: "Secret", slug: "secret", content: "<h1>Secret</h1>" }), {
    statusCode: 403,
    code: "files_wider_needs_card",
    message: "This is a private chat, so its bots only read /files/bot: what they make stays in /files/chat. " +
      "Putting it where more people can open it is for a person to do."
  });
  assert.equal(await fs.stat(await store.resolve(place, secret)).catch(() => null), null);
  assert.deepEqual(await versionsOf({ homeId, botId, path: secret }), []);
});

test("a page saved again under the same title keeps its key and gets a second version", async () => {
  const { page, real, text, key } = await savedParty("again");
  await pages.save({ place, title: "Party", slug: "again", content: text.replace("Saturday at eight.", "Saturday at nine.") });
  assert.equal(pageKeyOf(readPage(await fs.readFile(real, "utf8"))), key);
  assert.deepEqual((await versionsOf(page)).map((version) => [version.kind, version.current]), [["save", true], ["save", false]]);
});

test("another home sees none of a page's versions", async () => {
  const { page } = await savedParty("theirs-not");
  assert.equal((await versionsOf(page)).length, 1);
  assert.deepEqual(await versionsOf(page, other.homeId), []);
});

test("a tick is saved into the page's file", async () => {
  const { page, real } = await savedParty("ticked");
  assert.deepEqual(await pages.tick({ ...page, items: [{ tick: 1, done: true }] }), { changed: 1 });
  assert.match(await fs.readFile(real, "utf8"), /<li>Cake<\/li><li data-done="">Candles<\/li>/u);
});

test("while the home's files move, a tick is refused with why and the page is left as it was", async () => {
  const { page, real, text } = await savedParty("moving-tick");
  moving.add(homeId);
  try {
    await assert.rejects(pages.tick({ ...page, items: [{ tick: 0, done: true }] }), MOVING);
  } finally {
    moving.delete(homeId);
  }
  assert.equal(await fs.readFile(real, "utf8"), text);
});

test("while the home's files move, a page still gets its frame's address", async () => {
  const { page } = await savedParty("moving-frame");
  moving.add(homeId);
  try {
    assert.match((await pages.frame(page)).src, /^\/api\/pages\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/moving-frame\.html$/u);
  } finally {
    moving.delete(homeId);
  }
});

// A frame's address holds for an hour, and the viewer's every GET frame gives one that holds for another: someone who
// can no longer ask for the frame (who left the home) reads the page an hour at most.
test("a frame's address names its page and holds for an hour, and each frame asked for again holds for another", async (context) => {
  const { page, key } = await savedParty("framed-address");
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 12, 9, 0, 0) });
  const { src } = await pages.frame(page);
  assert.match(src, /^\/api\/pages\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/framed-address\.html$/u);
  assert.deepEqual(claimsOf(frameToken(src)), { h: homeId, b: botId, p: page.path, k: key, x: Date.UTC(2026, 11, 12, 10, 0, 0) / 1000 });
  context.mock.timers.setTime(Date.UTC(2026, 11, 12, 9, 59, 0));
  const renewed = frameToken((await pages.frame(page)).src);
  context.mock.timers.setTime(Date.UTC(2026, 11, 12, 10, 0, 1));
  await gone(pages.serve({ frameToken: frameToken(src), rest: "framed-address.html" }));
  assert.equal((await pages.serve({ frameToken: renewed, rest: "framed-address.html" })).type, "text/html; charset=utf-8", "the one asked for at 9:59 still opens");
  context.mock.timers.setTime(Date.UTC(2026, 11, 12, 10, 59, 1));
  await gone(pages.serve({ frameToken: renewed, rest: "framed-address.html" }));
});

// A frame's address names a path, and a file at that path may become another page (a bot saves one there anew) or go:
// it holds only while the file is still the page it was made for, by the key the page carries.
test("a frame's address opens neither another page put at its path, nor its folder's files once the page has gone", async () => {
  const { page, real, picture } = await savedParty("framed-replaced");
  const token = frameToken((await pages.frame(page)).src);
  const was = await fs.readFile(real, "utf8");
  await fs.writeFile(real, "<!DOCTYPE html><html><head><title>Another</title></head><body><p>Another page</p></body></html>");
  await gone(pages.serve({ frameToken: token, rest: "framed-replaced.html" }));
  await gone(pages.serve({ frameToken: token, rest: picture }));
  await fs.writeFile(real, was);
  assert.equal(String((await pages.serve({ frameToken: token, rest: picture })).body), INVITE, "the page it was made for, back, opens");
  await fs.rm(real);
  await gone(pages.serve({ frameToken: token, rest: picture }));
});

test("a framed page answers with the viewer's helper and its own script, sandboxed with scripts only", async () => {
  const { page } = await savedParty("framed");
  const { src } = await pages.frame(page);
  const framed = await pages.serve({ frameToken: frameToken(src), rest: "framed.html" });
  assert.equal(framed.type, "text/html; charset=utf-8");
  assert.deepEqual(framed.headers, headersOf(true));
  assert.match(framed.body, /<style id="mercbot-shell">/u);
  assert.match(framed.body, /window\.parent\.postMessage/u, "the helper is there");
  assert.match(framed.body, /document\.title = 'ran'/u, "and the page's own script");
  assert.match(framed.body, /<li data-tick="0">Cake<\/li><li data-tick="1">Candles<\/li>/u, "its checklist's items numbered for ticking");
});

test("a frame's address opens the files of its page's folder, its scripts included", async () => {
  const { page, real, picture } = await savedParty("framed-files");
  const token = frameToken((await pages.frame(page)).src);
  const file = await pages.serve({ frameToken: token, rest: picture });
  assert.deepEqual({ type: file.type, body: String(file.body), headers: file.headers }, { type: "image/png", body: INVITE, headers: headersOf(true) });
  await fs.writeFile(path.join(path.dirname(real), "framed-files.files", "run.js"), "window.ran = true;");
  assert.equal(String((await pages.serve({ frameToken: token, rest: "framed-files.files/run.js" })).body), "window.ran = true;");
});

test("every frame address but the page's own, unchanged and in time, answers the same 404", async (context) => {
  const { page } = await savedParty("guarded");
  const token = frameToken((await pages.frame(page)).src);
  await gone(pages.serve({ frameToken: token, rest: "other.html" }));
  await gone(pages.serve({ frameToken: token, rest: "guarded.files/../guarded.html" }));
  // A token changed to name another page of this bot's, or the page at this path in another home, where one is: its
  // seal no longer holds.
  await savedParty("guarded-other");
  await gone(pages.serve({ frameToken: forgedToken(token, (claims) => ({ ...claims, p: "/files/bot/Pages/guarded-other.html" })), rest: "guarded-other.html" }));
  const theirs = await store.resolve(store.botPlace(other), "/files/bot/Pages/guarded.html");
  await fs.mkdir(path.dirname(theirs), { recursive: true });
  await fs.writeFile(theirs, "<p>Their party</p>");
  await gone(pages.serve({ frameToken: forgedToken(token, (claims) => ({ ...claims, h: other.homeId, b: other.botId })), rest: "guarded.html" }));
  await gone(pages.serve({ frameToken: "not-a-token", rest: "guarded.html" }));
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() + 3600 * 1000 });
  await gone(pages.serve({ frameToken: token, rest: "guarded.html" }));
});

test("a page's key is the one its file carries, and a path with no page has none", async () => {
  const { page, key } = await savedParty("keyed");
  assert.equal(await pages.keyOf(page), key);
  assert.equal(await pages.keyOf({ ...page, path: "/files/bot/Pages/none.html" }), null);
});

// Opened on its own, by an address something else made for it (keyOf, serveOnItsOwn): the page without any script,
// and the files of its folder, only while the file still carries the key it is given.
test("a page opened on its own by its key answers without any script, and opens its folder's pictures", async () => {
  const { page, key, picture } = await savedParty("alone");
  const alone = await pages.serveOnItsOwn(page, { key, rest: "alone.html" });
  assert.deepEqual(alone.headers, headersOf(false));
  assert.doesNotMatch(alone.body, /<script/u, "neither the helper nor the page's own script");
  assert.match(alone.body, /<p>Saturday at eight\.<\/p>/u);
  assert.equal(String((await pages.serveOnItsOwn(page, { key, rest: picture })).body), INVITE);
});

test("a page opened on its own answers the same 404 to another key, no key, another page, a path that isn't a page's, and its scripts", async () => {
  const { page, real, key } = await savedParty("alone-guarded");
  await fs.writeFile(path.join(path.dirname(real), "alone-guarded.files", "run.js"), "window.ran = true;");
  await gone(pages.serveOnItsOwn(page, { key: "another-key", rest: "alone-guarded.html" }));
  await gone(pages.serveOnItsOwn(page, { key: "", rest: "alone-guarded.html" }));
  await gone(pages.serveOnItsOwn(page, { key, rest: "other.html" }));
  await gone(pages.serveOnItsOwn({ ...page, path: "/files/chat/alone-guarded.html" }, { key, rest: "alone-guarded.html" }));
  await gone(pages.serveOnItsOwn(page, { key, rest: "alone-guarded.files/run.js" }));
});

test("a different page put at the same path doesn't open by the old key, nor do the files of its folder", async () => {
  const { page, real, key, picture } = await savedParty("replaced");
  await fs.writeFile(real, "<!DOCTYPE html><html><head><meta name='mercbot-page' content='another-key'></head><body>Someone else's</body></html>");
  await gone(pages.serveOnItsOwn(page, { key, rest: "replaced.html" }));
  await gone(pages.serveOnItsOwn(page, { key, rest: picture }));
  assert.equal(await pages.keyOf(page), "another-key");
});

test("an older page without a key gets one when asked, written into its file, and keeps it", async () => {
  const { page, real } = await savedParty("older");
  await fs.writeFile(real, "<!DOCTYPE html><html><head><title>Old</title></head><body><p>An older page</p></body></html>");
  assert.equal(await pages.keyOf(page), null, "an older page has none");
  const given = await pages.keyOf(page, { give: true });
  assert.match(given, /^[A-Za-z0-9_-]{16}$/u);
  assert.equal(pageKeyOf(readPage(await fs.readFile(real, "utf8"))), given, "written into its file");
  assert.equal(await pages.keyOf(page, { give: true }), given, "and kept");
  assert.match((await pages.serveOnItsOwn(page, { key: given, rest: "older.html" })).body, /<p>An older page<\/p>/u);
});

test("a key is given only to a page that is there", async () => {
  await gone(pages.keyOf({ homeId, botId, path: "/files/bot/Pages/none.html", userId }, { give: true }));
});

test("a page changed with a command is saved again as an edit, with its card", async () => {
  const { page, real, text } = await savedParty("edited");
  await fs.writeFile(real, text.replace("Saturday at eight.", "Sunday at noon."));
  const edited = await pages.edited({ place, path: page.path });
  assert.deepEqual(edited, { path: page.path, title: "Party", summary: "Sunday at noon.", removed: [] });
  assert.deepEqual((await versionsOf(page)).map((version) => version.kind), ["edit", "save"]);
});

test("Restore brings an earlier version back as the newest, by the person, with the page's key", async () => {
  const { page, real, text, key } = await savedParty("restored");
  await fs.writeFile(real, text.replace("Saturday at eight.", "Sunday at noon."));
  await pages.edited({ place, path: page.path });
  const first = (await versionsOf(page)).at(-1);
  const versions = (await pages.restore({ ...page, versionId: first.id }, inHome(homeId))).versions;
  assert.deepEqual(versions.map((version) => [version.kind, version.userId]), [["restore", userId], ["edit", null], ["save", null]]);
  const restored = await fs.readFile(real, "utf8");
  assert.match(restored, /<p>Saturday at eight\.<\/p>/u);
  assert.equal(pageKeyOf(readPage(restored)), key);
  assert.match((await pages.serveOnItsOwn(page, { key, rest: "restored.html" })).body, /<p>Saturday at eight\.<\/p>/u);
});

test("restoring a version that isn't the page's is refused", async () => {
  const { page } = await savedParty("restore-refused");
  await assert.rejects(pages.restore({ ...page, versionId: "999999999" }, inHome(homeId)), {
    statusCode: 404,
    code: "files_page_version_not_found",
    message: "That version isn't there."
  });
});

test("the standalone copy carries everything inside it and loads nothing", async () => {
  const { page } = await savedParty("standalone");
  const copy = await pages.standalone(page);
  assert.equal(copy.name, "standalone.html");
  assert.match(copy.html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'/u);
  assert.match(copy.html, new RegExp(`<img src="data:image/png;base64,${Buffer.from(INVITE).toString("base64")}"`, "u"));
  assert.doesNotMatch(copy.html, /standalone\.files\//u);
});

test("a moved page keeps its versions and its key", async () => {
  const { page, real, key } = await savedParty("to-move");
  const moved = "/files/bot/Pages/to-move-moved.html";
  await fs.rename(real, await store.resolve(place, moved));
  await pages.pathChanged({ homeId, botId, from: page.path, to: moved });
  assert.deepEqual((await versionsOf({ ...page, path: moved })).map((version) => version.kind), ["save"]);
  assert.deepEqual(await versionsOf(page), []);
  assert.equal(await pages.keyOf({ ...page, path: moved }), key);
});

test("a deleted page's versions go with it", async () => {
  const { page, real } = await savedParty("to-delete");
  await fs.rm(real);
  await pages.pathChanged({ homeId, botId, from: page.path, to: null });
  assert.deepEqual(await versionsOf(page), []);
});

test("whatever follows pages is told of each move and delete after the page's own versions have followed", async () => {
  // Pages of their own, so the follower hears only this test's moves.
  const following = createPages({ store, resources, systemContext, env: SECRET_ENV, insecure: true });
  const { page, real } = await savedParty("followed");
  const followed = [];
  following.follow(async (change) => {
    const [{ from, to }] = change.moves;
    followed.push({ homeId: change.homeId, botId: change.botId, toBotId: change.toBotId, from, to, versions: (await versionsOf({ ...page, path: from })).length });
  });
  const moved = "/files/bot/Pages/followed-moved.html";
  await fs.rename(real, await store.resolve(place, moved));
  await following.pathChanged({ homeId, botId, from: page.path, to: moved });
  await following.pathChanged({ homeId, botId, from: moved, to: null });
  assert.deepEqual(followed, [
    { homeId, botId, toBotId: null, from: page.path, to: moved, versions: 0 },
    { homeId, botId, toBotId: null, from: moved, to: null, versions: 0 }
  ]);
});

test("a tick on a page deleted meanwhile doesn't bring it back", async () => {
  const { page, real } = await savedParty("tick-deleted");
  await fs.rm(real);
  await gone(pages.tick({ ...page, items: [{ tick: 0, done: true }] }));
  assert.equal(await fs.stat(real).catch(() => null), null, "the page stays deleted");
});

// A page in the home's own folder (/files/shared) is any bot's (D-74): its history is the page's, whichever bot saved it,
// while a page in a bot's own folder keeps to that bot.
test("a page in the home's folder has one history, whichever bot saved it", async () => {
  const shares = await homeWithBot("shared-pages");
  const [second] = await knex("bots").insert({ made_by: userId, workspace_id: shares.homeId, name: "Quill", color: "#1E86FC" }).returning("id");
  const otherBot = String(second.id);
  const options = inHome(shares.homeId);
  const placeOf = (bot) => store.placeFor({ homeId: shares.homeId, chatId: "1", chatKind: "public", botId: bot });
  const shared = "/files/shared/Pages/plan.html";
  const save = (bot, words, given = shared) => pages.save({ place: placeOf(bot), title: "Plan", slug: "plan", given, content: `<h1>Plan</h1><p>${words}</p>` });

  await save(shares.botId, "First.");
  await save(otherBot, "Second.");
  await save(otherBot, "Second.");
  const history = (bot, at = shared) => pages.versions({ homeId: shares.homeId, botId: bot, path: at }, options).then((answer) => answer.versions);
  const byFirst = await history(shares.botId);
  assert.deepEqual(byFirst.map((version) => [version.kind, version.current]), [["save", true], ["save", false]], "both saves, the same one again not twice");
  assert.deepEqual(await history(otherBot), byFirst, "the same history through either bot");
  // Either bot's Restore reaches the other's version.
  const restored = (await pages.restore({ homeId: shares.homeId, botId: otherBot, path: shared, userId, versionId: byFirst.at(-1).id }, options)).versions;
  assert.equal(restored.length, 3);
  assert.match(await fs.readFile(await store.resolve(placeOf(shares.botId), shared), "utf8"), /<p>First\.<\/p>/u);

  // A bot's own page keeps its own history.
  const own = "/files/bot/Pages/plan.html";
  await save(shares.botId, "Mine.", own);
  assert.equal((await history(shares.botId, own)).length, 1);
  assert.deepEqual(await history(otherBot, own), [], "another bot's page at that path has none of them");
});
