import assert from "node:assert/strict";
import test from "node:test";
import { createSednaCredentials } from "../../packages/integrations/src/server/sednaCredentials.js";

// Sedna's hourly key (D-93, sednaCredentials.js mint) when its token endpoint fails on its own side: the person is told
// to try again later, and the credentials aren't tried another way, as they are when Sedna turns them down. Sedna is a
// stand-in answering as its token endpoint does; no request leaves this process.

test("Sedna's token endpoint failing is a 502 saying to try again later, and the credentials aren't tried as a password", async () => {
  const sent = [];
  const fetch = async (url, init = {}) => {
    sent.push([init.method || "GET", String(url)]);
    return new Response(JSON.stringify({ error: "server_error" }), { status: 500, headers: { "content-type": "application/json" } });
  };
  const sedna = createSednaCredentials({ fetch });
  const error = await sedna.mint({ tenant: "acme", clientId: "client-1", clientSecret: "secret-1" }).then(() => null, (caught) => caught);
  assert.deepEqual([error?.statusCode, error?.code, error?.message, error?.params], [
    502, "integrations_sedna_token_failed", "Sedna didn't give a key just now. Try again in a few minutes.", { status: 500 }
  ]);
  assert.deepEqual(sent, [["POST", "https://acme.sednanetwork.com/platform/oauth/token"]], "only the token endpoint was asked");
});
