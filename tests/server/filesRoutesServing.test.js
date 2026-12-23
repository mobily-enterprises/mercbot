import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { registerRoutes } from "../../packages/files/src/server/registerRoutes.js";
import { registeredRoutes } from "../support/routeStandIn.mjs";
import { swapAfter } from "../support/swappedFolder.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// How the home's files routes serve, preview, take in and remove a file (D-20, D-47, D-74), as a person's request reaches
// them, on a store of the test's own and no database: a file a page could run (HTML, SVG) is only ever downloaded, a
// picture is shown in the page, an upload cut off or stopped leaves nothing, an upload's name is made safe, and a page
// removed takes its link with it.
const HOME = "41";

/**
 * The files routes on a store of the test's own, called as a person of home 41 on its own folder. `apps` answers a
 * file's pages (fileApps' pagesOf), `uploads` the request's one file, `raw` the request as Node has it; the pages'
 * changes of path are kept in `moved`.
 */
async function homeFolder(context, { apps = null, uploads = null } = {}) {
  const store = fileStoreIn(await tempFolder(context, "mercbot-files-serving-"));
  const moved = [];
  const pages = { pathChanged: async (change) => { moved.push(change); } };
  const files = { store, apps, storage: null, pages, media: { on: false } };
  const routes = registeredRoutes((http) => registerRoutes(http, { files, records: null, uploads }));
  /** The answer's status, headers and body, as Fastify's reply would send them; a file's stream is closed unread. */
  const call = async (method, route, { query = {}, body, raw = {} } = {}) => {
    const answer = { status: 200, headers: {} };
    const reply = {
      code: (status) => ((answer.status = status), reply),
      header: (name, value) => ((answer.headers[name] = value), reply),
      send: (sent) => ((answer.body = sent), reply)
    };
    await routes.get(`${method} /api/w/:workspaceSlug/files${route}`).handler({
      params: { workspaceSlug: "rossi" }, query, body, headers: {}, raw, ip: "127.0.0.1",
      workspace: { id: HOME }, user: { id: "1" }, callOptions: async () => ({})
    }, reply);
    if (answer.body instanceof Readable) answer.body.destroy();
    return answer;
  };
  const { shared } = await store.prepare(store.homePlace(HOME));
  return { shared, call, moved };
}

/** How a file is sent: its type, disposition and the header that stops a browser guessing another type. */
const sentAs = (answer) => [answer.status, answer.headers["content-type"], answer.headers["content-disposition"], answer.headers["x-content-type-options"]];

test("an HTML or SVG file is only ever downloaded, as bytes, never shown in the page", async (context) => {
  const { shared, call } = await homeFolder(context);
  await fs.writeFile(path.join(shared, "page.html"), "<script>alert(1)</script>");
  await fs.writeFile(path.join(shared, "logo.svg"), "<svg onload=\"alert(1)\"/>");
  assert.deepEqual(sentAs(await call("GET", "/content", { query: { path: "/files/shared/page.html" } })),
    [200, "application/octet-stream", "attachment; filename*=UTF-8''page.html", "nosniff"]);
  assert.deepEqual(sentAs(await call("GET", "/content", { query: { path: "/files/shared/logo.svg" } })),
    [200, "application/octet-stream", "attachment; filename*=UTF-8''logo.svg", "nosniff"]);
});

test("a picture is shown in the page as its own type", async (context) => {
  const { shared, call } = await homeFolder(context);
  await fs.writeFile(path.join(shared, "Rome trip.png"), "png");
  assert.deepEqual(sentAs(await call("GET", "/content", { query: { path: "/files/shared/Rome trip.png" } })),
    [200, "image/png", "inline; filename*=UTF-8''Rome%20trip.png", "nosniff"]);
});

test("a PDF is only ever downloaded, as bytes, never shown on Mercbot's own address", async (context) => {
  const { shared, call } = await homeFolder(context);
  await fs.writeFile(path.join(shared, "contract.pdf"), "%PDF-1.7");
  assert.deepEqual(sentAs(await call("GET", "/content", { query: { path: "/files/shared/contract.pdf" } })),
    [200, "application/octet-stream", "attachment; filename*=UTF-8''contract.pdf", "nosniff"]);
});

test("every file is sent sandboxed, so one opened in a tab of its own runs nothing and has no origin", async (context) => {
  const { shared, call } = await homeFolder(context);
  await fs.writeFile(path.join(shared, "notes.txt"), "notes");
  await fs.writeFile(path.join(shared, "photo.png"), "png");
  await fs.writeFile(path.join(shared, "page.html"), "<p>page</p>");
  const sandboxes = [];
  for (const name of ["notes.txt", "photo.png", "page.html"]) {
    sandboxes.push((await call("GET", "/content", { query: { path: `/files/shared/${name}` } })).headers["content-security-policy"]);
  }
  assert.deepEqual(sandboxes, ["sandbox", "sandbox", "sandbox"]);
});

test("a file asked for with download is downloaded, even one a page could show", async (context) => {
  const { shared, call } = await homeFolder(context);
  await fs.writeFile(path.join(shared, "photo.png"), "png");
  assert.deepEqual(sentAs(await call("GET", "/content", { query: { path: "/files/shared/photo.png", download: "1" } })),
    [200, "application/octet-stream", "attachment; filename*=UTF-8''photo.png", "nosniff"]);
});

test("a picture previews as a picture, and a sound as a sound", async (context) => {
  const { shared, call } = await homeFolder(context, { apps: { pagesOf: async () => assert.fail("a picture has no pages to make") } });
  await fs.writeFile(path.join(shared, "photo.jpg"), "jpg");
  await fs.writeFile(path.join(shared, "memo.wav"), "wav");
  const picture = await call("GET", "/preview", { query: { path: "/files/shared/photo.jpg" } });
  const sound = await call("GET", "/preview", { query: { path: "/files/shared/memo.wav" } });
  assert.deepEqual([picture.status, picture.body, sound.status, sound.body], [200, { kind: "image" }, 200, { kind: "sound" }]);
});

test("any other file previews as pictures of its pages, saying whether it has more", async (context) => {
  const asked = [];
  const { shared, call } = await homeFolder(context, {
    apps: { pagesOf: async (place, virtualPath) => {
      asked.push([place.homeId, virtualPath]);
      return { pages: [Buffer.from("page one"), Buffer.from("page two")], more: true };
    } }
  });
  await fs.writeFile(path.join(shared, "contract.pdf"), "pdf");
  const preview = await call("GET", "/preview", { query: { path: "/files/shared/contract.pdf" } });
  assert.deepEqual([preview.status, preview.body], [200, {
    kind: "pages",
    pages: [`data:image/png;base64,${Buffer.from("page one").toString("base64")}`, `data:image/png;base64,${Buffer.from("page two").toString("base64")}`],
    more: true
  }]);
  assert.deepEqual(asked, [[HOME, "/files/shared/contract.pdf"]]);
});

test("a file with no pages to show, or whose pages can't be made, has no preview, saying so", async (context) => {
  let pages = async () => ({ pages: [], more: false });
  const { shared, call } = await homeFolder(context, { apps: { pagesOf: (...args) => pages(...args) } });
  await fs.writeFile(path.join(shared, "backup.zip"), "zip");
  const refused = { error: "There's no preview for this kind of file.", code: "files_preview_unsupported", params: {} };
  const none = await call("GET", "/preview", { query: { path: "/files/shared/backup.zip" } });
  pages = async () => { throw new Error("the converter stopped"); };
  const failed = await call("GET", "/preview", { query: { path: "/files/shared/backup.zip" } });
  assert.deepEqual([none.status, none.body, failed.status, failed.body], [415, refused, 415, refused]);
});

/** The request's one file as the multipart reader hands it over: `name`, its bytes, and whether the reader cut it off. */
const uploading = (name, { truncated = false } = {}) => ({
  readSingleMultipartFile: async () => ({
    fileName: name,
    mimeType: "text/plain",
    stream: Object.assign(Readable.from([Buffer.from("the minutes")]), { truncated })
  })
});

test("an upload cut off at the size limit is refused, naming it, and nothing of it is kept", async (context) => {
  const { shared, call } = await homeFolder(context, { uploads: uploading("minutes.txt", { truncated: true }) });
  const refused = await call("POST", "/upload");
  assert.deepEqual([refused.status, refused.body], [413, {
    error: "That file is too big; the limit is 150 MB.",
    code: "files_upload_too_big",
    params: { limitMb: 150 }
  }]);
  assert.deepEqual(await fs.readdir(path.join(shared, "Uploads")), []);
});

test("an upload whose request stopped partway is refused as incomplete, and nothing of it is kept", async (context) => {
  const { shared, call } = await homeFolder(context, { uploads: uploading("minutes.txt") });
  const refused = await call("POST", "/upload", { raw: { readableAborted: true } });
  assert.deepEqual([refused.status, refused.body], [400, {
    error: "That file didn't arrive whole: the upload stopped. Try again.",
    code: "files_upload_incomplete",
    params: {}
  }]);
  assert.deepEqual(await fs.readdir(path.join(shared, "Uploads")), []);
});

test("an upload's name keeps no folders, slashes or control characters, and at most its last 120 characters", async (context) => {
  const long = `${"a".repeat(150)}.txt`;
  for (const [given, kept] of [
    ["../../notes/pl\u0000an\n.md", "plan.md"],
    ["C:\\Users\\pat\\report.txt", "C:Userspatreport.txt"],
    [long, long.slice(-120)],
    ["\u0001\u0002", "file"],
    ["", "file"]
  ]) {
    const { shared, call } = await homeFolder(context, { uploads: uploading(given) });
    const taken = await call("POST", "/upload");
    assert.deepEqual([taken.status, taken.body], [200, { path: `/files/shared/Uploads/${kept}`, name: kept, size: 11, type: "text/plain" }], JSON.stringify(given));
    assert.deepEqual(await fs.readdir(path.join(shared, "Uploads")), [kept]);
  }
});

test("removing a page takes its link with it", async (context) => {
  const { shared, call, moved } = await homeFolder(context);
  await fs.writeFile(path.join(shared, "plan.md"), "# Plan");
  const removed = await call("DELETE", "", { query: { path: "/files/shared/plan.md" } });
  assert.deepEqual([removed.status, removed.body], [200, { removed: "/files/shared/plan.md" }]);
  assert.deepEqual(moved, [{ homeId: HOME, botId: undefined, from: "/files/shared/plan.md", to: null }]);
  assert.deepEqual(await fs.readdir(shared), []);
});

test("ticking a checklist in a file that isn't a page is refused, and the file stays as it was", async (context) => {
  const { shared, call } = await homeFolder(context);
  await fs.writeFile(path.join(shared, "plan.txt"), "- [ ] Rome in May");
  const refused = await call("POST", "/check", { body: { path: "/files/shared/plan.txt", line: 0, checked: true } });
  assert.deepEqual([refused.status, refused.body], [400, { error: "Only pages have checklists.", code: "files_checklist_not_page", params: {} }]);
  assert.equal(await fs.readFile(path.join(shared, "plan.txt"), "utf8"), "- [ ] Rome in May");
});

/** The home's folder `d` swapped for a link to `outside` once the server has looked up the real path of one ending in `checked`. */
const swapAfterCheck = (context, { shared, outside, checked }) => swapAfter(context, "realpath", checked, { folder: path.join(shared, "d"), outside });

/** The home's folder with d/notes.txt in it, and a folder outside it holding notes.txt of its own. */
async function withOutside(context, how) {
  const home = await homeFolder(context, how);
  const outside = await tempFolder(context, "mercbot-files-outside-");
  await fs.writeFile(path.join(outside, "notes.txt"), "the server's secrets");
  await fs.mkdir(path.join(home.shared, "d"));
  await fs.writeFile(path.join(home.shared, "d", "notes.txt"), "the home's notes");
  return { ...home, outside };
}

const outsideRefused = (answer) => [answer.status, answer.body?.code];

test("a folder swapped for a link after the file in it was checked never leads a read elsewhere: what's opened is what's checked", async (context) => {
  const { shared, outside, call } = await withOutside(context);
  swapAfterCheck(context, { shared, outside, checked: path.join("d", "notes.txt") });
  const shown = await call("GET", "/preview", { query: { path: "/files/shared/d/notes.txt" } });
  assert.deepEqual(outsideRefused(shown), [400, "files_path_outside"], JSON.stringify(shown.body));
});

test("a folder swapped for a link after the file in it was checked never leads a removal elsewhere", async (context) => {
  const { shared, outside, call } = await withOutside(context);
  swapAfterCheck(context, { shared, outside, checked: path.join("d", "notes.txt") });
  const removed = await call("DELETE", "", { query: { path: "/files/shared/d/notes.txt" } });
  assert.deepEqual(outsideRefused(removed), [400, "files_path_outside"], JSON.stringify(removed.body));
  assert.equal(await fs.readFile(path.join(outside, "notes.txt"), "utf8"), "the server's secrets");
});

test("a folder swapped for a link after the file in it was checked never leads a move out of it elsewhere", async (context) => {
  const { shared, outside, call } = await withOutside(context);
  swapAfterCheck(context, { shared, outside, checked: path.join("d", "notes.txt") });
  const moved = await call("POST", "/move", { body: { from: "/files/shared/d/notes.txt", to: "/files/shared/kept.txt" } });
  assert.deepEqual(outsideRefused(moved), [400, "files_path_outside"], JSON.stringify(moved.body));
  assert.deepEqual([await fs.readdir(outside), await fs.readdir(shared)], [["notes.txt"], ["d", "d-was"]]);
});

test("a folder swapped for a link after a move's destination was checked never takes the file elsewhere", async (context) => {
  const { shared, outside, call } = await withOutside(context);
  await fs.writeFile(path.join(shared, "plan.txt"), "the home's plan");
  swapAfterCheck(context, { shared, outside, checked: path.join("shared", "d") });
  const moved = await call("POST", "/move", { body: { from: "/files/shared/plan.txt", to: "/files/shared/d/plan.txt" } });
  assert.deepEqual(outsideRefused(moved), [400, "files_path_outside"], JSON.stringify(moved.body));
  assert.deepEqual(await fs.readdir(outside), ["notes.txt"]);
  assert.equal(await fs.readFile(path.join(shared, "plan.txt"), "utf8"), "the home's plan");
});

test("a folder swapped for a link after an upload's folder was checked never takes the upload elsewhere", async (context) => {
  const { shared, outside, call } = await withOutside(context, { uploads: uploading("minutes.txt") });
  swapAfterCheck(context, { shared, outside, checked: path.join("shared", "d") });
  const uploaded = await call("POST", "/upload", { query: { folder: "/files/shared/d" } });
  assert.deepEqual(outsideRefused(uploaded), [400, "files_path_outside"], JSON.stringify(uploaded.body));
  assert.deepEqual(await fs.readdir(outside), ["notes.txt"]);
});

test("a folder swapped for a link after a new folder's place was checked never makes the folder elsewhere", async (context) => {
  const { shared, outside, call } = await withOutside(context);
  swapAfterCheck(context, { shared, outside, checked: path.join("shared", "d") });
  const made = await call("POST", "/folder", { body: { path: "/files/shared/d/Trips" } });
  assert.deepEqual(outsideRefused(made), [400, "files_path_outside"], JSON.stringify(made.body));
  assert.deepEqual(await fs.readdir(outside), ["notes.txt"]);
});
