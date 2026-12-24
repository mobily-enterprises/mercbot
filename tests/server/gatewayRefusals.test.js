import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { DATA_LIMITS, startGateway } from "../../packages/files/src/server/gateway.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// The gateway's refusals a bot's program meets (D-49, D-126, D-183): a request it can't proxy, a data host request it
// won't take, and how many of a command's refusals the command is told. Nothing here leaves this machine: every target
// is refused before the gateway connects anywhere.

/** The gateway's own refusal, byte for byte: `status` and the words a person (or the bot) reads. */
const refusal = (status, words) =>
  `HTTP/1.1 ${status}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(words)}\r\n\r\n${words}`;

/** The data host's answer, byte for byte: `status` with JSON `json`. */
const dataAnswer = (status, json) => {
  const body = JSON.stringify(json);
  return `HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`;
};

/** Sends `request` to the gateway's socket and resolves to all it answers once the connection closes. */
const askAt = (socketPath, request) => new Promise((resolve) => {
  const socket = net.connect(socketPath);
  let answer = "";
  socket.on("data", (chunk) => (answer += chunk));
  // The gateway may end the connection before reading all of a request it refuses: what it answered is what counts.
  socket.on("error", () => {});
  socket.on("close", () => resolve(answer));
  socket.write(request);
});

/** A gateway in a folder of the test's own, closed before its folder goes. */
async function gatewayIn(context) {
  const cleanup = cleanupStack(context);
  const socketPath = path.join(await tempFolder(cleanup, "mb-gateway-refusals-"), "gateway.sock");
  let gateway = null;
  cleanup.after(() => gateway?.close());
  gateway = await startGateway({ socketPath });
  return { gateway, socketPath };
}

/** A gateway serving a command's data host with `handle`, the requests that reached it in `asked`. */
async function dataHost(context, handle = async () => ({ status: 200, json: {} })) {
  const { gateway, socketPath } = await gatewayIn(context);
  const asked = [];
  gateway.serve({
    token: "t0ken",
    handle: async (given) => {
      asked.push(given);
      return handle(given);
    }
  });
  const request = (headers, body = "") => askAt(socketPath,
    `POST http://data.mercbot/tables/people/import HTTP/1.1\r\nHost: data.mercbot\r\nX-Mercbot-Data-Token: t0ken\r\n${headers}\r\n\r\n${body}`);
  return { asked, request };
}

test("the data host refuses a Content-Length that isn't a whole number of bytes, before its handler hears of it", async (context) => {
  const { asked, request } = await dataHost(context);
  const bad = dataAnswer("400 Bad Request", { error: "Bad Content-Length." });
  for (const length of ["ten", "-1", "1.5"]) assert.equal(await request(`Content-Length: ${length}`), bad, length);
  assert.deepEqual(asked, []);
});

test("the data host refuses a file over 10 MB, before its handler hears of it", async (context) => {
  const { asked, request } = await dataHost(context);
  assert.equal(DATA_LIMITS.body, 10 * 1024 * 1024 + 64 * 1024);
  assert.equal(await request(`Content-Length: ${DATA_LIMITS.body + 1}`), dataAnswer("413 Payload Too Large", { error: "The file is bigger than 10 MB: split it." }));
  assert.deepEqual(asked, []);
});

test("the data host answers 500 with the handler's own words when it fails, and its own when the handler has none", async (context) => {
  const failures = [new Error("The table people has no column age."), new Error("")];
  const { asked, request } = await dataHost(context, async () => {
    throw failures.shift();
  });
  assert.equal(await request("Content-Length: 4", "name"), dataAnswer("500 Internal Server Error", { error: "The table people has no column age." }));
  assert.equal(await request("Content-Length: 4", "name"), dataAnswer("500 Internal Server Error", { error: "Something went wrong." }));
  assert.deepEqual(asked.map((given) => given.body), ["name", "name"]);
});

test("a request whose head passes 64 KB is refused as too large, and the bot is told", async (context) => {
  const { gateway, socketPath } = await gatewayIn(context);
  // A head that never ends, past the 64 KB a head may have.
  const answer = await askAt(socketPath, `GET http://web.example.test/ HTTP/1.1\r\nX-Padding: ${"a".repeat(64 * 1024)}`);
  assert.equal(answer, refusal("431 Request Header Fields Too Large", "Too large."));
  assert.deepEqual(gateway.notes(), ["Too large."]);
});

// A program that never ends its head and never stops sending (`cat /dev/zero | nc`): the gateway answers, then ends the
// connection itself, rather than reading on, without end, what the program still sends.
test("a connection whose head passes 64 KB is closed by the gateway once it answers, while the program still sends", { timeout: 20000 }, async (context) => {
  const { socketPath } = await gatewayIn(context);
  const socket = net.connect({ path: socketPath, allowHalfOpen: true });
  context.after(() => socket.destroy());
  socket.on("error", () => {});
  let answer = "";
  socket.on("data", (chunk) => (answer += chunk));
  const closed = new Promise((resolve) => socket.on("close", resolve));
  await new Promise((resolve) => socket.on("connect", resolve));
  socket.write(`GET http://web.example.test/ HTTP/1.1\r\nX-Padding: ${"a".repeat(64 * 1024)}`);
  await new Promise((resolve) => socket.once("end", resolve));
  assert.equal(answer, refusal("431 Request Header Fields Too Large", "Too large."));
  // The program sends on: the gateway has closed the connection, and the program's side closes with it.
  socket.write("a".repeat(64 * 1024));
  await closed;
  assert.equal(socket.destroyed, true);
});

test("a request whose target isn't an address is refused as not a proxy request, and the bot is told", async (context) => {
  const { gateway, socketPath } = await gatewayIn(context);
  assert.equal(await askAt(socketPath, "GET /index.html HTTP/1.1\r\nHost: web.example.test\r\n\r\n"), refusal("400 Bad Request", "Only proxy requests are accepted."));
  assert.deepEqual(gateway.notes(), ["Only proxy requests are accepted."]);
});

test("an https:// address sent as a plain proxy request is refused, pointing at CONNECT, and the bot is told", async (context) => {
  const { gateway, socketPath } = await gatewayIn(context);
  const words = "Only http:// is proxied directly; https:// goes through CONNECT.";
  assert.equal(await askAt(socketPath, "GET https://web.example.test/ HTTP/1.1\r\nHost: web.example.test\r\n\r\n"), refusal("400 Bad Request", words));
  assert.deepEqual(gateway.notes(), [words]);
});

/** The gateway's refusal of private address 10.0.0.`n`, as the bot is told it. */
const privateNote = (n) => `Mercbot's gateway doesn't connect to 10.0.0.${n}: it's not a public address.`;

test("a command is told its first 10 refusals, then how many more there were", async (context) => {
  const { gateway, socketPath } = await gatewayIn(context);
  for (let n = 1; n <= 13; n += 1) {
    assert.equal(await askAt(socketPath, `CONNECT 10.0.0.${n}:443 HTTP/1.1\r\n\r\n`), refusal("403 Forbidden", privateNote(n)));
  }
  assert.deepEqual(gateway.notes(), [
    ...Array.from({ length: 10 }, (_, index) => privateNote(index + 1)),
    "Mercbot's gateway refused 3 more connections."
  ]);
});

test("past its first 10 refusals, a command's repeat of one it was told isn't counted again", async (context) => {
  const { gateway, socketPath } = await gatewayIn(context);
  for (let n = 1; n <= 11; n += 1) await askAt(socketPath, `CONNECT 10.0.0.${n}:443 HTTP/1.1\r\n\r\n`);
  await askAt(socketPath, "CONNECT 10.0.0.1:443 HTTP/1.1\r\n\r\n");
  assert.deepEqual(gateway.notes().slice(10), ["Mercbot's gateway refused 1 more connections."]);
});
