import assert from "node:assert/strict";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { registerRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// The home's own folder through its files routes (D-47, D-74), as a person's request reaches them: Find in a folder
// bigger than the newest 300 the browser lists, which the server searches whole (data pass), and ticking an old
// Markdown page's checklist, which writes the page only while it is still as the tick read it, so a bot's save or
// another tick landing meanwhile, on any server (D-15), is never lost.
const HOME = "41";

/** The files routes on a store of the test's own, called as a person of home 41 on its own folder. */
async function homeFolder(context) {
  const store = fileStoreIn(await tempFolder(context, "mercbot-files-find-"));
  const routes = registeredRoutes((http) => registerRoutes(http, { files: { store, apps: null, storage: null, pages: null }, records: null, uploads: null }));
  const call = (method, route, { query = {}, body } = {}) => callRoute(routes.get(`${method} /api/w/:workspaceSlug/files${route}`).handler, {
    params: { workspaceSlug: "rossi" }, query, body, headers: {}, workspace: { id: HOME }, user: { id: "1" }, callOptions: async () => ({})
  }, { status: 200 });
  const { shared } = await store.prepare(store.homePlace(HOME));
  return { store, shared, call };
}

/** `count` files named scan-0000.pdf…, scan-0000 the oldest, each a minute newer than the one before. */
async function scans(dir, count) {
  for (let at = 0; at < count; at += 1) {
    const file = path.join(dir, `scan-${String(at).padStart(4, "0")}.pdf`);
    await fs.writeFile(file, "x");
    const time = new Date(Date.UTC(2026, 0, 1) + at * 60000);
    await fs.utimes(file, time, time);
  }
}

test("Find in a folder of 1,000 files finds an old one, from the whole folder, in any case", async (context) => {
  const { shared, call } = await homeFolder(context);
  await scans(shared, 1000);
  await fs.mkdir(path.join(shared, "Scans 2025"));

  const listed = await call("GET", "", { query: { folder: "/files/shared" } });
  assert.deepEqual([listed.status, listed.body.entries.length, listed.body.left], [200, 301, 700], "the folder and its newest 300");
  assert.equal(listed.body.entries.some((entry) => entry.path === "/files/shared/scan-0007.pdf"), false, "the old one isn't among them");

  const found = await call("GET", "", { query: { folder: "/files/shared", q: "SCAN-0007" } });
  assert.deepEqual([found.status, found.body.entries.map((entry) => entry.path), found.body.left, found.body.partial],
    [200, ["/files/shared/scan-0007.pdf"], 0, false]);
  const folders = await call("GET", "", { query: { folder: "/files/shared", q: "scans 20" } });
  assert.deepEqual(folders.body.entries, [{ path: "/files/shared/Scans 2025", folder: true }], "a folder is found by its name too");
  const many = await call("GET", "", { query: { folder: "/files/shared", q: "scan-0" } });
  assert.deepEqual([many.body.entries.length, many.body.entries[0].path, many.body.left], [300, "/files/shared/scan-0999.pdf", 700],
    "more than 300 matches: the newest 300 of them, the rest counted");
});

test("Find looks at the files whose name matches, as many in a folder of 1,000 as in one of 10", async (context) => {
  const looked = async (count) => {
    const { shared, call } = await homeFolder(context);
    await scans(shared, count);
    let stats = 0;
    const stat = fs.stat;
    const counting = context.mock.method(fs, "stat", async (...args) => {
      stats += 1;
      return stat(...args);
    });
    const found = await call("GET", "", { query: { folder: "/files/shared", q: "scan-0007" } });
    counting.mock.restore();
    assert.deepEqual(found.body.entries.map((entry) => entry.path), ["/files/shared/scan-0007.pdf"]);
    return stats;
  };
  const few = await looked(10);
  const many = await looked(1000);
  assert.equal(many, few, `a folder of 1,000 looked at ${many} files, one of 10 at ${few}`);
});

/** An old Markdown page in the home's folder, as `text`; its path and real file. */
async function page(shared, text) {
  const real = path.join(shared, "plan.md");
  await fs.writeFile(real, text);
  return { real, tick: (line, checked = true) => ({ query: {}, body: { path: "/files/shared/plan.md", line, checked } }) };
}

/**
 * The page's reads by the route, with `meanwhile` run (once per read, as `meanwhile(read)` says) between each read and
 * its answer. The route reads the page it opened (/proc/<pid>/fd/<n>, fileStore.js openFoundIn).
 */
function between(context, real, meanwhile) {
  const read = fsSync.promises.readFile;
  let reads = 0;
  context.mock.method(fsSync.promises, "readFile", async (file, ...rest) => {
    const text = await read(file, ...rest);
    if (file === real || fsSync.realpathSync(String(file)) === real) await meanwhile((reads += 1));
    return text;
  });
}

test("a bot's save landing while an item is ticked is kept, and the tick is made on it", async (context) => {
  const { shared, call } = await homeFolder(context);
  const { real, tick } = await page(shared, "- [ ] Rome in May\n- [ ] Pack");
  between(context, real, async (read) => {
    if (read === 1) await fs.writeFile(real, "- [ ] Rome in May\n- [ ] Pack\n- [ ] Book the trains");
  });
  const ticked = await call("POST", "/check", tick(0));
  assert.deepEqual([ticked.status, ticked.body], [200, { line: 0, checked: true }]);
  assert.equal(await fs.readFile(real, "utf8"), "- [x] Rome in May\n- [ ] Pack\n- [ ] Book the trains");
});

test("two items ticked at once are both kept", async (context) => {
  const { shared, call } = await homeFolder(context);
  const { real, tick } = await page(shared, "- [ ] Rome in May\n- [ ] Pack");
  let second = null;
  // The second tick comes and is saved while the first has read the page and not yet written it.
  between(context, real, async (read) => {
    if (read === 1) second = await call("POST", "/check", tick(1));
  });
  const first = await call("POST", "/check", tick(0));
  assert.deepEqual([first.status, second.status], [200, 200]);
  assert.equal(await fs.readFile(real, "utf8"), "- [x] Rome in May\n- [x] Pack");
});

test("a page that keeps changing while it's ticked is refused, saying to try again, and keeps what was saved", async (context) => {
  const { shared, call } = await homeFolder(context);
  const { real, tick } = await page(shared, "- [ ] Rome in May");
  between(context, real, (read) => fs.writeFile(real, `- [ ] Rome in May\n- [ ] Stop ${read}`));
  const ticked = await call("POST", "/check", tick(0));
  assert.deepEqual([ticked.status, ticked.body.error, ticked.body.code],
    [409, "The page changed while it was being ticked. Try again.", "files_page_changed"]);
  assert.equal(await fs.readFile(real, "utf8"), "- [ ] Rome in May\n- [ ] Stop 3", "the bot's last save, untouched");
});
