import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { davRequest } from "tsdav";

// A CalDAV or CardDAV server's answers are XML from someone else's server, read by tsdav (xml-js, on sax). An answer that
// declares entities, external (XXE) or an entity bomb, is refused as unreadable: no address fetched, no file read,
// nothing expanded. XML's own five entities still read as their characters.

const MARKER = "local-file-contents-7f3a";

async function answer(xml) {
  const fetch = async () => new Response(xml, { status: 207, headers: { "content-type": "application/xml; charset=utf-8" } });
  return davRequest({ url: "https://dav.example.test/home/", init: { method: "PROPFIND", namespace: "d", body: {} }, fetch });
}

// sax refuses an entity XML doesn't define itself as an invalid character entity, at the `;` that ends it.
const ENTITY_REFUSED = /^Invalid character entity\nLine: 0\nColumn: \d+\nChar: ;$/u;

const multistatus = (doctype, name) =>
  `<?xml version="1.0" encoding="utf-8"?>${doctype}<d:multistatus xmlns:d="DAV:"><d:response><d:href>/home/</d:href>` +
  `<d:propstat><d:prop><d:displayname>${name}</d:displayname></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>` +
  "</d:response></d:multistatus>";

test("an answer's external entities fetch nothing and read no file", async (t) => {
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    res.end(MARKER);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = await mkdtemp(path.join(tmpdir(), "dav-xxe-"));
  t.after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const file = path.join(dir, "secret.txt");
  await writeFile(file, MARKER);
  const site = `http://127.0.0.1:${server.address().port}`;
  const doctype =
    `<!DOCTYPE d:multistatus [<!ENTITY web SYSTEM "${site}/entity"><!ENTITY file SYSTEM "${pathToFileURL(file)}">` +
    `<!ENTITY % remote SYSTEM "${site}/dtd"> %remote;]>`;

  const results = await answer(multistatus(doctype, "Home &web; &file; &amp; done"));

  assert.deepEqual(asked, []);
  assert.equal(JSON.stringify(results).includes(MARKER), false);
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, false);
  assert.match(results[0].parseError, ENTITY_REFUSED);
});

test("an entity bomb in an answer is not expanded", async () => {
  const levels = ['<!ENTITY a0 "lol">'];
  for (let i = 1; i < 10; i += 1) levels.push(`<!ENTITY a${i} "${`&a${i - 1};`.repeat(10)}">`);

  const results = await answer(multistatus(`<!DOCTYPE d:multistatus [${levels.join("")}]>`, "&a9;"));

  assert.equal(results.length, 1);
  assert.equal(results[0].ok, false);
  assert.match(results[0].parseError, ENTITY_REFUSED);
  assert.equal(JSON.stringify(results).includes("lollol"), false);
});

test("XML's own entities still read as their characters", async () => {
  const [result] = await answer(multistatus("", "Tom &amp; Jerry &lt;3"));

  assert.equal(result.props.displayname, "Tom & Jerry <3");
});
