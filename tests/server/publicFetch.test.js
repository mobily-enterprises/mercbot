import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { publicFetch } from "../../packages/account/src/server/publicAddress.js";

// fetch for addresses that could be anywhere (publicAddress.js publicFetch): what it answers and sends, here against a
// web server of the test's own on this machine (`insecure`, as tests only pass, lets it through the address check, which
// publicAddresses.test.js and websites.test.js try).

/** A web server of the test's own on a port the system picks, closed with the test: its address and what it was asked. */
async function webServer(context, handler) {
  const asked = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      asked.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
      handler(request, response);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { base: `http://127.0.0.1:${server.address().port}`, asked };
}

test("an answer of 204, 205 or 304 comes back with its status and headers and no body", async (context) => {
  const { base } = await webServer(context, (request, response) => {
    response.writeHead(Number(request.url.slice(1)), { etag: '"v1"' });
    response.end();
  });
  for (const status of [204, 205, 304]) {
    const answer = await publicFetch(true)(`${base}/${status}`);
    assert.deepEqual([answer.status, answer.headers.get("etag"), answer.body], [status, '"v1"', null], String(status));
  }
});

test("a redirect comes back as the answer, never followed by publicFetch itself", async (context) => {
  const { base, asked } = await webServer(context, (request, response) => {
    if (request.url === "/elsewhere") return response.end("arrived");
    response.writeHead(302, { location: "/elsewhere" });
    return response.end();
  });
  const answer = await publicFetch(true)(`${base}/start`);
  assert.deepEqual([answer.status, answer.headers.get("location")], [302, "/elsewhere"]);
  assert.deepEqual(asked.map((request) => request.url), ["/start"]);
});

test("a request stopped by its caller ends with the caller's reason", async (context) => {
  let heard;
  const reached = new Promise((resolve) => {
    heard = resolve;
  });
  // A server that never answers.
  const { base } = await webServer(context, () => heard());
  const stop = new AbortController();
  const asking = publicFetch(true)(`${base}/slow`, { signal: stop.signal });
  await reached;
  const reason = new Error("The person closed the page.");
  stop.abort(reason);
  await assert.rejects(asking, (error) => error === reason);
});

test("an answer with a status above 599 is refused, never handed on", async (context) => {
  const { base } = await webServer(context, (_request, response) => {
    response.writeHead(600);
    response.end("odd");
  });
  await assert.rejects(publicFetch(true)(`${base}/odd`), {
    name: "RangeError",
    message: 'init["status"] must be in the range of 200 to 599, inclusive.'
  });
});
