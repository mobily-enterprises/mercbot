import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createWebAccess } from "../../packages/apps/src/server/webAccess.js";

// A script's call to an outside address (webAccess.js, D-35): only the methods a web service's API uses, and no
// redirects, so an allowed address can't send the call (and its secret headers) on to one that isn't. The stand-in
// site answers on this machine, so `insecure` (D-54) lets it be listed.

/** A stand-in site on a port the system picks: what it heard, by method and path, and its address. */
async function standInSite(context, answer) {
  const heard = [];
  const server = http.createServer((request, response) => {
    heard.push(`${request.method} ${request.url}`);
    answer(request, response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => server.close());
  return { heard, address: `http://127.0.0.1:${server.address().port}` };
}

/** Scripts' web access on a home whose list allows the stand-in's address, with no secret headers. */
const webAccess = () => createWebAccess({ resources: { appWebAccess: { queryAll: async () => [{ headers: null }] }, auditEvents: {} }, env: {}, insecure: true });

test("a script's call with a method web services' APIs don't use is refused, and nothing is sent", async (context) => {
  const site = await standInSite(context, (_request, response) => response.end("ok"));
  await assert.rejects(webAccess().fetch(`${site.address}/items`, { method: "TRACE" }, {}), { message: "method TRACE isn't allowed" });
  assert.deepEqual(site.heard, []);
});

test("a script's call answered with a redirect isn't followed: the script gets the answer and where it pointed", async (context) => {
  const site = await standInSite(context, (request, response) => {
    if (request.url === "/old") response.writeHead(302, { location: "/new", "content-type": "text/plain" }).end("moved");
    else response.end("the new place");
  });
  const answer = await webAccess().fetch(`${site.address}/old`, {}, {});
  assert.deepEqual(answer, { status: 302, ok: false, headers: { "content-type": "text/plain", location: "/new" }, text: "moved", json: null });
  assert.deepEqual(site.heard, ["GET /old"], "the address it pointed to was never asked");
});
