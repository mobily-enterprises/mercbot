import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createFolderSite } from "../../packages/websites/src/server/folderSite.js";
import { markerFile } from "../../packages/websites/src/server/marker.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A folder website's page (D-84, folderSite.js) swapped in with two renames: the old copy put back when the second
// fails, a page's file never written outside its folder, a folder Mercbot may not write in said so, and a copy swapped
// in when another copy of the page filled its place meanwhile. Each test's folder is its own; the file system's refusals
// and the other copy's swap are the file system's own, as Node gives them, at the moment a test needs one.

const index = (text) => ({ path: "index.html", type: "text/html", content: Buffer.from(text) });
/** A file system refusal as Node's gives it: its words and its code. */
const fsError = (code, syscall, where) => Object.assign(new Error(`${code}: refused, ${syscall} '${where}'`), { code, syscall, path: where });
const refusal = (error) => [error?.statusCode, error?.code, error?.message, error?.params];

test("a page whose new copy can't be swapped in keeps its old copy at its address", async (context) => {
  const site = await tempFolder(context, "mb-site-restore-");
  const folder = createFolderSite(site);
  await folder.put("party", [markerFile("m-1"), index("first")]);
  // The second rename, the new copy into the page's place, fails as a busy disk's does.
  const rename = fs.rename;
  const renames = [];
  context.mock.method(fs, "rename", async (from, to) => {
    renames.push([path.basename(from), path.basename(to)]);
    if (renames.length === 2) throw fsError("EBUSY", "rename", to);
    return rename(from, to);
  });
  const failed = await folder.put("party", [markerFile("m-1"), index("second")]).then(() => null, (error) => error);
  assert.deepEqual(refusal(failed), [
    409, "websites_folder_failed",
    `Writing in ${site} failed (EBUSY). Check the website's folder in Settings → Website and that its disk has room, then try again.`,
    { folder: site }
  ]);
  assert.equal(renames.length, 3, "the old copy was renamed back");
  assert.deepEqual(renames[2], [renames[0][1], "party"]);
  assert.deepEqual(await fs.readdir(site), ["party"], "nothing else is left beside it");
  assert.equal(await fs.readFile(path.join(site, "party", "index.html"), "utf8"), "first");
  assert.deepEqual(await folder.read("party"), { exists: true, marker: "m-1" });
});

test("a page's file whose path leaves its folder is refused, and nothing is written outside it", async (context) => {
  const site = await tempFolder(context, "mb-site-outside-");
  const folder = createFolderSite(site);
  await folder.put("party", [markerFile("m-1"), index("first")]);
  const failed = await folder.put("party", [markerFile("m-1"), { path: "../escaped.html", type: "text/html", content: Buffer.from("x") }, index("second")])
    .then(() => null, (error) => error);
  assert.deepEqual(refusal(failed), [
    409, "websites_folder_failed",
    `Writing in ${site} failed (an unknown error). Check the website's folder in Settings → Website and that its disk has room, then try again.`,
    { folder: site }
  ]);
  assert.deepEqual(await fs.readdir(site), ["party"], "nothing was written beside the page");
  assert.equal(await fs.readFile(path.join(site, "party", "index.html"), "utf8"), "first", "the page was never swapped");
});

test("a folder Mercbot may not write in is refused in words naming it, whichever way the system says so", async (context) => {
  const site = await tempFolder(context, "mb-site-readonly-");
  for (const code of ["EACCES", "EPERM", "EROFS"]) {
    context.mock.method(fs, "access", async (where) => { throw fsError(code, "access", where); });
    const failed = await createFolderSite(site).check().then(() => null, (error) => error);
    assert.deepEqual(refusal(failed), [
      409, "websites_folder_not_writable", `Mercbot may not write in ${site}. Let the user Mercbot runs as write there.`, { folder: site }
    ], code);
    context.mock.restoreAll();
  }
});

test("a copy whose place another copy of the page filled between its two renames is swapped in for that one", async (context) => {
  const site = await tempFolder(context, "mb-site-together-");
  const folder = createFolderSite(site);
  // The page's other put at the same moment (its two publishes at once) finishes its swap just before this one's second
  // rename: the place this one found empty is filled.
  const rename = fs.rename;
  let renames = 0;
  context.mock.method(fs, "rename", async (from, to) => {
    renames += 1;
    if (renames === 2) {
      await fs.mkdir(path.join(site, "party"));
      await fs.writeFile(path.join(site, "party", "index.html"), "other");
    }
    return rename(from, to);
  });
  await folder.put("party", [markerFile("m-1"), index("mine")]);
  assert.deepEqual(await fs.readdir(site), ["party"], "nothing else is left beside it");
  assert.equal(await fs.readFile(path.join(site, "party", "index.html"), "utf8"), "mine");
  assert.deepEqual(await folder.read("party"), { exists: true, marker: "m-1" });
});
