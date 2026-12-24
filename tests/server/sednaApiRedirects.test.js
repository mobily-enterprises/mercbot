import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { SednaUncertainError, downloadDocument, sednaCall, sednaGet } from "../../packages/bots/src/server/sednaApi.js";

// The bots' Sedna reads and changes (sednaApi.js, D-93) never follow an answer sending Mercbot elsewhere: a redirect
// could name any address, this machine's and its network's included. A local stand-in for Sedna answers with a redirect
// to a probe on this machine, which must never be asked; only a download's first answer, Sedna's signed link, is read
// as a redirect, and that link's own answer is never followed further.

/** A server on this machine answering with `answer`, closed when the test ends: `{ url, hits }`. */
async function listening(context, answer) {
  const hits = [];
  const server = createServer((request, response) => {
    hits.push(`${request.method} ${request.url}`);
    answer(request, response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}`, hits };
}

/** Sedna's stand-in, redirecting every request but a download's to the probe; a download's link is its /storage. */
async function redirectingSedna(context) {
  const probe = await listening(context, (_request, response) => response.writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ data: { id: "1", type: "message", attributes: { subject: "Probe" } } })));
  const sedna = await listening(context, (request, response) => {
    const location = request.url.startsWith("/platform/2019-01-01/download/") ? "/storage/recap.pdf" : `${probe.url}/private`;
    response.writeHead(request.url.startsWith("/platform/") && location.startsWith("/") ? 307 : 302, { location }).end();
  });
  const access = { api: `${sedna.url}/platform/2019-01-01`, key: { token: "key-1", fetch: (...args) => globalThis.fetch(...args) } };
  return { probe, sedna, access };
}

test("a read of Sedna's API answering with a redirect is refused, and where it pointed is never asked", async (context) => {
  const { probe, sedna, access } = await redirectingSedna(context);
  await assert.rejects(sednaGet(access, "/message/1"), { message: "Sedna couldn't be reached. Try again in a few minutes." });
  assert.deepEqual(sedna.hits, ["GET /platform/2019-01-01/message/1"]);
  assert.deepEqual(probe.hits, [], "the redirect wasn't followed");
});

test("a change Sedna answers with a redirect isn't known to be made, and where it pointed is never asked", async (context) => {
  const { probe, sedna, access } = await redirectingSedna(context);
  const error = await sednaCall(access, "POST", "/message", { body: { data: {} } }).then(() => null, (caught) => caught);
  assert.ok(error instanceof SednaUncertainError, String(error));
  assert.deepEqual(sedna.hits, ["POST /platform/2019-01-01/message"]);
  assert.deepEqual(probe.hits, [], "the redirect wasn't followed");
});

test("a download's signed link answering with a redirect doesn't download, and where it pointed is never asked", async (context) => {
  const { probe, sedna, access } = await redirectingSedna(context);
  await assert.rejects(downloadDocument(access, { id: "9", name: "recap.pdf" }), { message: "recap.pdf didn't download. Try again in a few minutes." });
  assert.deepEqual(sedna.hits, ["GET /platform/2019-01-01/download/document/9", "GET /storage/recap.pdf"]);
  assert.deepEqual(probe.hits, [], "the redirect wasn't followed");
});
