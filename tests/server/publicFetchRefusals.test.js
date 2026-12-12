import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { publicFetch, publicHost } from "../../packages/account/src/server/publicAddress.js";

// Mercbot's own outside requests reach public internet addresses only (publicAddress.js): written as an address or found
// by name, a private one is refused (PRIVATE_ADDRESS) before anything is sent, as the product runs them, without the
// tests' `insecure` (D-54).

/** A web server of the test's own on this machine, on a port the system picks, closed with the test: its port and what it was asked. */
async function webServer(context) {
  const asked = [];
  const server = http.createServer((request, response) => {
    asked.push(request.url);
    response.end("reached");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { port: server.address().port, asked };
}

test("a request to a private address written as one is refused before it is sent", async () => {
  await assert.rejects(publicFetch()("http://10.0.0.1/metadata"), { code: "PRIVATE_ADDRESS", message: "10.0.0.1 is a private network address" });
});

test("a request to a name that leads to this machine is refused, and nothing reaches it", async (context) => {
  const { port, asked } = await webServer(context);
  await assert.rejects(publicFetch()(`http://localhost:${port}/inside`), { code: "PRIVATE_ADDRESS", message: "localhost is a private network address" });
  assert.deepEqual(asked, []);
});

test("a mail server's host written as a private address is refused", async () => {
  await assert.rejects(publicHost("10.0.0.1"), { code: "PRIVATE_ADDRESS", message: "10.0.0.1 is a private network address" });
});

test("a mail server's host named by a name that leads to this machine is refused", async () => {
  await assert.rejects(publicHost("localhost"), { code: "PRIVATE_ADDRESS", message: "localhost is a private network address" });
});
