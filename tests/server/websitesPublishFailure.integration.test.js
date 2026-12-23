import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test, { after } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { serveFolder } from "../support/staticSite.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { createPages } from "../../packages/files/src/server/pages.js";
import { WEBSITES_OWNS } from "../../packages/websites/src/server/WebsitesFeature.js";
import { createWebsites } from "../../packages/websites/src/server/websites.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A home's website is held by a lease (D-84, websites.js `claim`) while a page is published or unpublished, against the
// disposable test database and a folder website: claimed in one short transaction, the upload made with no transaction
// open, and let go in another that records it. Another publish, an unpublish, a change of the website's address or
// place, or its removal asked meanwhile is refused, saying to try again in a moment; a lease whose server stopped is
// taken over once it has ended; and one held longer than it lasts is renewed. A first publish that fails leaves the page
// no place, and the next one publishes it in the one copy Unpublish takes away. The folder's swap is held at a rename
// (fs.rename, as Node gives it) until the test lets it go, or fails as a busy disk's does, so each order is the one the
// test names.

/**
 * A home of the test's own with its person and a bot, a folder website a web server here serves, and the bot's page.
 * `holdCopy(count)` makes every publish wait once its website is read, before its copy is made: `reached` once `count`
 * of them are there, `release()` lets them all on.
 */
// One connection and the files' and websites' handles for the file, stopped after every test's own cleanup has run;
// each test has its own home, folders, web server and website.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { features } = await ownedHandles(knex, fileCleanup, { "mercbot.files": FILES_OWNS, "mercbot.websites": WEBSITES_OWNS });

async function siteWithPage(context, name) {
  const cleanup = cleanupStack(context);
  const [person] = await newPeople({ knex, cleanup }, ["Pat"]);
  const { homeId } = await newHome({ knex, cleanup }, person, { ownerMember: false, name: "Website", slug: name });
  const [bot] = await knex("bots").insert({ made_by: person, workspace_id: homeId, name: "Paige", color: "#1E86FC" }).returning("id");
  const dir = await tempFolder(cleanup, `mercbot-${name}-`);
  const store = fileStoreIn(path.join(dir, "files"));
  const pages = createPages({ store, ...features["mercbot.files"], env: {} });
  let copyHeld = null;
  const holdCopy = (count = 1) => {
    const hold = { count, arrived: 0 };
    hold.reached = new Promise((resolve) => { hold.reach = resolve; });
    hold.released = new Promise((resolve) => {
      hold.release = () => {
        copyHeld = null;
        resolve();
      };
    });
    copyHeld = hold;
    return hold;
  };
  const copying = { published: async (...args) => {
    const hold = copyHeld;
    if (hold) {
      hold.arrived += 1;
      if (hold.arrived === hold.count) hold.reach();
      await hold.released;
    }
    return pages.published(...args);
  } };
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const websites = createWebsites({ ...features["mercbot.websites"], env, pages: copying, runsThisCopy: async () => true, sealed: sealedValuesFor(env) });
  const options = { context: features["mercbot.websites"].systemContext("the websites test, as a person in the home").forWorkspace(homeId) };
  const siteDir = path.join(dir, "www");
  await fs.mkdir(siteDir);
  const web = await serveFolder(siteDir, { at: "/site/" });
  context.after(web.close);
  await websites.save({ kind: "folder", folder: siteDir, baseUrl: web.url }, options);
  const page = { homeId, botId: String(bot.id), path: "/files/bot/Pages/party.html" };
  await fs.mkdir(path.dirname(await store.resolve(page, page.path)), { recursive: true });
  await fs.writeFile(await store.resolve(page, page.path), "<title>Party</title><h1>Party</h1>");
  const rows = async () => (await knex("page_publications").where({ workspace_id: homeId }).select("slug", "path", "published_at"))
    .map((row) => [row.slug, row.path, row.published_at !== null]);
  const website = () => knex("home_websites").where({ workspace_id: homeId });
  /** The website's lease: who holds it, and whether it is live on the database's clock. */
  const lease = async () => {
    const row = await website().first("publishing_by", knex.raw("publishing_until > now() as live"));
    return [row.publishing_by, row.live];
  };
  return { knex, websites, options, page, siteDir, web, rows, website, lease, holdCopy };
}

const busy = (from, to) => Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}' -> '${to}'`), { code: "EBUSY", syscall: "rename" });

/**
 * fs.rename as a test drives it: the calls `held` names (1 for the first) wait until the test lets them go (`reached(n)`
 * once call n is there; `pass(n)` lets it on, `fail(n)` refuses it as a busy disk does); every other call is Node's own,
 * or refused as a busy disk refuses it while `othersFail(true)`.
 */
function renames(context, held = [1]) {
  const rename = fs.rename;
  let calls = 0;
  let failing = false;
  const gates = new Map(held.map((n) => {
    const gate = {};
    gate.reached = new Promise((resolve) => { gate.reach = resolve; });
    gate.released = new Promise((resolve) => { gate.release = resolve; });
    return [n, gate];
  }));
  context.mock.method(fs, "rename", async (from, to) => {
    calls += 1;
    const gate = gates.get(calls);
    if (gate) {
      gate.reach();
      if ((await gate.released) === "fail") throw busy(from, to);
    } else if (failing) {
      throw busy(from, to);
    }
    return rename(from, to);
  });
  return {
    reached: (n = held[0]) => gates.get(n).reached,
    pass: (n = held[0]) => gates.get(n).release("pass"),
    fail: (n = held[0]) => gates.get(n).release("fail"),
    othersFail: (on) => { failing = on; }
  };
}

/** What a failed call answers: its status, code and words. */
const refusal = (error) => [error?.statusCode, error?.code, error?.message];
const refused = (call) => call.then(() => null, (error) => error);
const folderFailed = (siteDir) => [
  409, "websites_folder_failed",
  `Writing in ${siteDir} failed (EBUSY). Check the website's folder in Settings → Website and that its disk has room, then try again.`
];
const BUSY = [409, "websites_busy", "Another publish or change of the home's website is under way: try again in a moment."];
const FREE = [null, null];

test("a first publish that fails leaves the page no place on the website", async (context) => {
  const { websites, options, page, siteDir, rows, lease } = await siteWithPage(context, "fail-alone");
  const held = renames(context);
  const failing = refused(websites.publish({ ...page, confirmed: true }, options));
  await held.reached();
  held.fail();
  assert.deepEqual(refusal(await failing), folderFailed(siteDir));
  assert.deepEqual(await rows(), [], "its reservation is gone");
  assert.equal((await websites.state(page, options)).publication, null);
  assert.deepEqual(await fs.readdir(siteDir), [], "nothing of it is on the website");
  assert.deepEqual(await lease(), FREE, "the website is free again");
});

// Two publishes of one page asked at the same moment both reach their claim together: the one that claims the website
// is held at its upload's rename, so the other's claim, whichever order the database takes them in, finds it held.
test("two publishes of one page at the same moment: one puts it at its address, and the other is refused while it does", async (context) => {
  const { websites, options, page, web, siteDir, rows, lease, holdCopy } = await siteWithPage(context, "two-at-once");
  const held = renames(context);
  const copies = holdCopy(2);
  const both = [1, 2].map(() => websites.publish({ ...page, confirmed: true }, options).then((answer) => answer.publication.url, refusal));
  await copies.reached;
  copies.release();
  await held.reached();
  assert.deepEqual(await Promise.race(both), BUSY, "the other is refused while the first uploads");
  held.pass();
  const answers = await Promise.all(both);
  assert.deepEqual([answers.find((answer) => typeof answer === "string"), answers.find(Array.isArray)], [`${web.url}party/`, BUSY]);
  assert.deepEqual([await rows(), await fs.readdir(siteDir), await lease()], [[["party", page.path, true]], ["party"], FREE]);
});

test("a publish while another publish to the home's website is under way is refused, saying to try again in a moment", async (context) => {
  const { websites, options, page, web, rows, lease } = await siteWithPage(context, "busy-publish");
  const held = renames(context);
  const first = websites.publish({ ...page, confirmed: true }, options);
  await held.reached();
  assert.deepEqual(refusal(await refused(websites.publish({ ...page, confirmed: true }, options))), BUSY);
  held.pass();
  assert.equal((await first).publication.url, `${web.url}party/`);
  assert.deepEqual(await rows(), [["party", page.path, true]]);
  assert.deepEqual(await lease(), FREE, "the website is free again");
});

// The race the lease closes: two publishes of one page at once had shared one reservation, and the one that failed took
// it away under the other. Now the second is refused while the first holds the website, and once the first has failed
// the next publish puts the page in one copy, the one its publication names, so Unpublish takes it all away.
test("a page whose first publish failed while a second was refused is published by the next, in the one copy Unpublish takes away", async (context) => {
  const { websites, options, page, web, siteDir, rows } = await siteWithPage(context, "fail-then-publish");
  const held = renames(context);
  const first = refused(websites.publish({ ...page, confirmed: true }, options));
  await held.reached();
  assert.deepEqual(refusal(await refused(websites.publish({ ...page, confirmed: true }, options))), BUSY);
  held.fail();
  assert.deepEqual(refusal(await first), folderFailed(siteDir));
  assert.equal((await websites.publish({ ...page, confirmed: true }, options)).publication.url, `${web.url}party/`);
  assert.deepEqual([await rows(), await fs.readdir(siteDir)], [[["party", page.path, true]], ["party"]], "one copy, and its publication");
  assert.equal((await websites.state(page, options)).publication.url, `${web.url}party/`);
  assert.equal((await websites.unpublish(page, options)).publication, null);
  assert.deepEqual([await rows(), await fs.readdir(siteDir)], [[], []], "nothing of the page is left on the website");
});

test("a publish that fails after the page was published leaves it published at its address", async (context) => {
  const { websites, options, page, web, siteDir, rows } = await siteWithPage(context, "fail-later");
  const done = await websites.publish({ ...page, confirmed: true }, options);
  assert.equal(done.publication.url, `${web.url}party/`);
  const held = renames(context, []);
  held.othersFail(true);
  const failed = await refused(websites.publish({ ...page, confirmed: true }, options));
  held.othersFail(false);
  assert.deepEqual(refusal(failed), folderFailed(siteDir));
  assert.deepEqual(await rows(), [["party", page.path, true]], "the page's place is there");
  assert.equal((await websites.state(page, options)).publication.url, `${web.url}party/`);
  assert.deepEqual(await fs.readdir(siteDir), ["party"]);
});

test("an unpublish while the page's publish is under way is refused, and the page is published once it is in", async (context) => {
  const { websites, options, page, web, siteDir, rows } = await siteWithPage(context, "unpublish-during");
  const held = renames(context);
  const publishing = websites.publish({ ...page, confirmed: true }, options);
  await held.reached();
  assert.deepEqual(refusal(await refused(websites.unpublish(page, options))), BUSY);
  held.pass();
  assert.equal((await publishing).publication.url, `${web.url}party/`);
  assert.deepEqual([await rows(), await fs.readdir(siteDir)], [[["party", page.path, true]], ["party"]]);
});

// A publish confirms the website as its claim reads it: one whose website was set up again at another address (which
// then needs its first publish confirmed) while its copy was being made is refused until the person confirms.
test("a publish whose website moved to a new address while its copy was made asks to confirm first", async (context) => {
  const { websites, options, page, web, siteDir, rows, lease, holdCopy } = await siteWithPage(context, "confirm-moved");
  await websites.publish({ ...page, confirmed: true }, options); // the website's first publish, confirmed
  const copy = holdCopy();
  const waiting = refused(websites.publish({ ...page, confirmed: false }, options));
  await copy.reached; // past its first look at the website, which was confirmed
  await websites.save({ kind: "folder", folder: siteDir, baseUrl: `${web.url}moved/` }, options);
  copy.release();
  assert.deepEqual(refusal(await waiting), [409, "websites_confirm_first", "Publishing puts this page on the internet, for anyone. Confirm to go on."]);
  assert.deepEqual([await rows(), await fs.readdir(siteDir), await lease()], [[["party", page.path, true]], ["party"], FREE]);
});

test("changing the website's address while a publish is under way is refused, and it keeps its address", async (context) => {
  const { websites, options, page, web, siteDir } = await siteWithPage(context, "readdress-during");
  const held = renames(context);
  const publishing = websites.publish({ ...page, confirmed: true }, options);
  await held.reached();
  assert.deepEqual(refusal(await refused(websites.save({ kind: "folder", folder: siteDir, baseUrl: `${web.url}moved/` }, options))), BUSY);
  held.pass();
  assert.equal((await publishing).publication.url, `${web.url}party/`);
  assert.deepEqual([(await websites.describe(options)).website.baseUrl, (await websites.state(page, options)).publication.url], [web.url, `${web.url}party/`]);
});

// Removing the website is refused while a page's publish holds it, and moving where it uploads by the page's own
// publication, reserved as the publish claimed the website; both are refused again once the page is in
// (websites_pages_published), so the page stays published where its publication says.
test("removing the website while a page's first publish is under way is refused, and the page is published once it is in", async (context) => {
  const { websites, options, page, web, siteDir, rows } = await siteWithPage(context, "remove-during");
  const held = renames(context);
  const publishing = websites.publish({ ...page, confirmed: true }, options);
  await held.reached();
  assert.deepEqual(refusal(await refused(websites.remove(page.homeId, options))), BUSY);
  held.pass();
  assert.equal((await publishing).publication.url, `${web.url}party/`);
  assert.deepEqual(refusal(await refused(websites.remove(page.homeId, options))), [
    409, "websites_pages_published",
    "The page “party” is published on this website. Unpublish it before removing the website: open the page, select Share, then Unpublish."
  ]);
  assert.deepEqual([await rows(), await fs.readdir(siteDir)], [[["party", page.path, true]], ["party"]]);
  assert.equal((await websites.state(page, options)).publication.url, `${web.url}party/`, "the website is still there");
});

test("moving the website to another folder while a page's first publish is under way is refused, naming the page, before and after it is in", async (context) => {
  const { websites, options, page, web, siteDir, rows } = await siteWithPage(context, "move-during");
  const elsewhere = `${siteDir}-elsewhere`;
  await fs.mkdir(elsewhere);
  const pagesOn = [
    409, "websites_pages_published",
    "The page “party” is published on this website. Unpublish it before changing where the website uploads: open the page, select Share, then Unpublish."
  ];
  const held = renames(context);
  const publishing = websites.publish({ ...page, confirmed: true }, options);
  await held.reached();
  assert.deepEqual(refusal(await refused(websites.save({ kind: "folder", folder: elsewhere, baseUrl: web.url }, options))), pagesOn);
  held.pass();
  assert.equal((await publishing).publication.url, `${web.url}party/`);
  assert.deepEqual(refusal(await refused(websites.save({ kind: "folder", folder: elsewhere, baseUrl: web.url }, options))), pagesOn);
  assert.equal((await websites.describe(options)).website.folder, siteDir, "the website still uploads where the page is");
  assert.deepEqual([await rows(), await fs.readdir(siteDir), await fs.readdir(elsewhere)], [[["party", page.path, true]], ["party"], []]);
});

// A server that stopped while it published (a deploy, a crash) leaves its lease on the website; it ends by itself, and
// the next publish takes the website over.
test("a publish takes over a lease whose server stopped, once it has ended", async (context) => {
  const { knex, websites, options, page, web, rows, website, lease } = await siteWithPage(context, "lease-ended");
  await website().update({ publishing_by: "a stopped server", publishing_until: knex.raw("now() - interval '1 second'") });
  assert.equal((await websites.publish({ ...page, confirmed: true }, options)).publication.url, `${web.url}party/`);
  assert.deepEqual([await rows(), await lease()], [[["party", page.path, true]], FREE]);
});

// The upload runs with no transaction open: the database holds no session of the test's database in a transaction
// while the page's copy is being put on the website, and the website's lease is live.
test("no database connection is held in a transaction while a page uploads", async (context) => {
  const { knex, websites, options, page, web, lease } = await siteWithPage(context, "no-connection-held");
  const held = renames(context);
  const publishing = websites.publish({ ...page, confirmed: true }, options);
  await held.reached();
  const { rows: [open] } = await knex.raw(
    "select count(*)::int as n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and xact_start is not null"
  );
  const [holder, live] = await lease();
  held.pass();
  assert.equal((await publishing).publication.url, `${web.url}party/`);
  assert.deepEqual([open.n, typeof holder, live], [0, "string", true], "no session in a transaction, and the website held by the publish");
});

// A slow upload (a big page to S3-compatible storage) outlasts the lease's 120 seconds: its server renews it every 30,
// on a clock the test moves (websites.js's own timers, moduleClock), so no other publish takes the website over meanwhile.
test("a publish under way renews its lease on the website every 30 seconds", async (context) => {
  const { knex, websites, options, page, web, website, lease } = await siteWithPage(context, "lease-renewed");
  const clock = moduleClock(context, "websites.js");
  const held = renames(context);
  const publishing = websites.publish({ ...page, confirmed: true }, options);
  await held.reached();
  await website().update({ publishing_until: knex.raw("now() + interval '1 second'") }); // about to end
  const left = async () => (await website().first(knex.raw("round(extract(epoch from publishing_until - now()))::int as s"))).s;
  await clock.advance(29_999);
  const before = await left();
  await clock.advance(1);
  // The renewal is the timer's own work, a database update: it lands within a few turns, read until it has or, if it
  // never does, failing in words rather than spinning until the runner's time limit.
  let after = await left();
  for (let turn = 0; after === before && turn < 1000; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    after = await left();
  }
  held.pass();
  if (after === before) {
    await publishing;
    assert.fail("the lease was never renewed after 30 s");
  }
  assert.equal((await publishing).publication.url, `${web.url}party/`);
  assert.deepEqual([before, after, await lease()], [1, 120, FREE]);
});

// A page deleted in the home's files while its publish uploads loses its publication (pageChanged); the publish then
// finds it gone and takes the copy it put back off, so the website keeps nothing no publication names.
test("a page deleted while its publish uploads is taken back off the website, and the publish says the page isn't here", async (context) => {
  const { websites, options, page, siteDir, rows, lease } = await siteWithPage(context, "deleted-during");
  const held = renames(context);
  const publishing = refused(websites.publish({ ...page, confirmed: true }, options));
  await held.reached();
  await websites.pageChanged({ homeId: page.homeId, botId: page.botId, moves: [{ from: page.path, to: null }] });
  held.pass();
  assert.deepEqual(refusal(await publishing), [404, "websites_page_not_found", "This page isn't here."]);
  assert.deepEqual([await rows(), await fs.readdir(siteDir), await lease()], [[], [], FREE]);
});
