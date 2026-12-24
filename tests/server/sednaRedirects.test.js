import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createSednaCredentials } from "../../packages/integrations/src/server/sednaCredentials.js";

// Sedna's address is always <tenant>.sednanetwork.com (D-93), and an answer from there sending Mercbot elsewhere is
// never followed: a redirect would reach any address, this machine's and its network's included. A local stand-in for
// Sedna answers every request with a redirect to a probe on this machine, which must never be asked.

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

async function redirectingSedna(context) {
  const probe = await listening(context, (request, response) => response.writeHead(200, { "content-type": "application/json" })
    .end(JSON.stringify({ access_token: "probe", data: { id: "1", attributes: { name: "Probe" } } })));
  const sedna = await listening(context, (request, response) => response.writeHead(302, { location: `${probe.url}/private` }).end());
  return { probe, sedna, credentials: createSednaCredentials({ standIn: sedna.url }) };
}

const VALUES = Object.freeze({ tenant: "acme", clientId: "client-1", clientSecret: "secret-1" });
const unreachable = (error) => [error?.statusCode, error?.code, error?.params?.host];

test("Sedna's token endpoint answering with a redirect is unreachable, and where it pointed is never asked", async (context) => {
  const { probe, sedna, credentials } = await redirectingSedna(context);
  const error = await credentials.mint(VALUES).then(() => null, (caught) => caught);
  assert.deepEqual(unreachable(error), [502, "integrations_sedna_unreachable", "acme.sednanetwork.com"]);
  assert.deepEqual(sedna.hits, ["POST /acme/platform/oauth/token"]);
  assert.deepEqual(probe.hits, [], "the redirect wasn't followed");
});

test("a read of Sedna's API answering with a redirect is unreachable, and where it pointed is never asked", async (context) => {
  const { probe, sedna, credentials } = await redirectingSedna(context);
  const access = { token: "key-1", fetch: (...args) => globalThis.fetch(...args) };
  const error = await credentials.check({ values: VALUES, access, people: [] }).then(() => null, (caught) => caught);
  assert.deepEqual(unreachable(error), [502, "integrations_sedna_unreachable", "acme.sednanetwork.com"]);
  assert.deepEqual(sedna.hits, ["GET /acme/platform/2019-01-01/company/me"]);
  assert.deepEqual(probe.hits, [], "the redirect wasn't followed");
});
