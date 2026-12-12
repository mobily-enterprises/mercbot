import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createPages } from "../../packages/files/src/server/pages.js";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A page's copies that carry the files of its folder (D-74, D-84): a standalone copy to download and the copy that goes
// on a home's own website. Where the home keeps its files is asked as often for a page with many files of its own as
// for one with a few; and a server with no secret to sign frames with says pages can't be shown.

const PAGE = "/files/bot/Pages/party.html";
const SECRET = { AUTH_LOCAL_SESSION_SECRET: "pages-copies-test-secret-0123456789" };

/**
 * Bot 2's page naming `count` pictures of its own folder (party.files/p<i>.png), on a store that counts how often it asks
 * where home 1 keeps its files; `asks()` answers that count since the last call.
 */
async function pageWithFiles(context, count) {
  const dir = await tempFolder(context, "mb-pages-copies-");
  let asked = 0;
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => {
    asked += 1;
    return null;
  }, settle: async () => {}, explain: async () => {} });
  const place = store.botPlace({ homeId: "1", botId: "2" });
  const folder = await store.resolve(place, "/files/bot/Pages/party.files");
  await mkdir(folder, { recursive: true });
  let html = "<h1>Party</h1>";
  for (let at = 0; at < count; at += 1) {
    await writeFile(path.join(folder, `p${at}.png`), `PICTURE ${at}`);
    html += `<img src="party.files/p${at}.png">`;
  }
  await writeFile(await store.resolve(place, PAGE), html);
  const pages = createPages({ store, resources: { pageVersions: {} }, systemContext: () => ({ forWorkspace: () => ({}) }), env: SECRET });
  return {
    pages,
    asks: () => {
      const answer = asked;
      asked = 0;
      return answer;
    }
  };
}

test("a standalone copy asks where the home keeps its files as often with 30 files of its own as with 3", async (context) => {
  const asksFor = async (count) => {
    const { pages, asks } = await pageWithFiles(context, count);
    asks();
    const { html } = await pages.standalone({ homeId: "1", botId: "2", path: PAGE });
    assert.equal(html.match(/src="data:image\/png;base64,/gu)?.length, count, "every picture is inside the copy");
    assert.ok(html.includes(`src="data:image/png;base64,${Buffer.from(`PICTURE ${count - 1}`).toString("base64")}"`), "the last one too");
    return asks();
  };
  assert.deepEqual([await asksFor(3), await asksFor(30)], [2, 2], "once for the page and once for the files it names");
});

test("a page published on a website asks where the home keeps its files as often carrying 40 files as 3", async (context) => {
  const asksFor = async (count) => {
    const { pages, asks } = await pageWithFiles(context, count);
    asks();
    const { files } = await pages.published({ homeId: "1", botId: "2", path: PAGE }, { stamp: "stamp-1" });
    assert.deepEqual(files.map((file) => file.path).sort(), Array.from({ length: count }, (_, at) => `party.files/p${at}.png`).sort());
    assert.equal(String(files.find((file) => file.path === `party.files/p${count - 1}.png`).content), `PICTURE ${count - 1}`);
    return asks();
  };
  assert.deepEqual([await asksFor(3), await asksFor(40)], [2, 2], "once for the page and once for the files it carries");
});

test("a server with no session secret in staging or production refuses to show pages, saying so", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mb-pages-unavailable-"));
  const real = await store.resolve(store.botPlace({ homeId: "1", botId: "2" }), PAGE);
  await mkdir(path.dirname(real), { recursive: true });
  await writeFile(real, "<h1>Party</h1>");
  for (const APP_ENV of ["production", "staging"]) {
    const pages = createPages({ store, resources: { pageVersions: {} }, systemContext: () => ({ forWorkspace: () => ({}) }), env: { APP_ENV } });
    await assert.rejects(pages.frame({ homeId: "1", botId: "2", path: PAGE }), {
      name: "FilesError",
      statusCode: 503,
      code: "files_pages_unavailable",
      message: "Pages can't be shown on this server right now."
    }, APP_ENV);
  }
});
