import assert from "node:assert/strict";
import { constants } from "node:fs";
import { open, readFile as readFileText, readdir, writeFile as writeText } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sandboxGateway, sizeText, startGateway } from "../../packages/files/src/server/gateway.js";
import { MERCBOT_DATA } from "../../packages/files/src/server/mercbotData.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { withinOrFail } from "../support/within.mjs";

/** The gateway's own refusal, byte for byte: `status` and the words a person (or the bot) reads. */
const refusal = (status, words) =>
  `HTTP/1.1 ${status}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(words)}\r\n\r\n${words}`;

/** The gateway's refusal of `host`, an address that isn't public. */
const notPublic = (host) => refusal("403 Forbidden", `Mercbot's gateway doesn't connect to ${host}: it's not a public address.`);

/** The data host's answer, byte for byte: `status` with JSON `json`. */
const dataAnswer = (status, json) => {
  const body = JSON.stringify(json);
  return `HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`;
};

/** Sends `request` to a gateway, at its socket's path or at `{ port, host }`, and resolves to all it answers. */
const askAt = (where, request) => new Promise((resolve) => {
  const socket = net.connect(where);
  let answer = "";
  socket.on("data", (chunk) => (answer += chunk));
  socket.on("close", () => resolve(answer));
  socket.on("error", (error) => resolve(`error ${error.code}`));
  socket.write(request);
});

/** A stand-in on this machine's loopback, each connection handled by `onConnection`, closed when the test ends. */
async function listening(context, onConnection) {
  const server = net.createServer(onConnection);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return server;
}

/** A stand-in that sends `bytes` to whoever connects, then ends. */
async function sender(context, bytes) {
  const server = await listening(context, (socket) => {
    socket.on("error", () => {});
    socket.end(Buffer.alloc(bytes, 7));
  });
  return server.address().port;
}

/**
 * A stand-in that reads all it's sent: `received()` is how much, and `closed` resolves once a connection to it has
 * closed, after which nothing more arrives on it.
 */
async function reader(context) {
  let got = 0;
  let ended;
  const closed = new Promise((resolve) => {
    ended = resolve;
  });
  const server = await listening(context, (socket) => {
    socket.on("error", () => {});
    socket.on("data", (chunk) => (got += chunk.length));
    socket.on("close", ended);
  });
  return { port: server.address().port, received: () => got, closed };
}

/** A stand-in web server that keeps each request's head in `heads` and answers "ok". */
const webStandIn = (context, heads) => listening(context, (socket) => socket.once("data", (chunk) => {
  heads.push(chunk.toString("latin1"));
  socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
}));

/** A gateway in a folder of the test's own, with these stand-ins and options. */
async function gatewayWith(context, standIns, options = {}) {
  // Closed before its folder goes.
  const cleanup = cleanupStack(context);
  const socketPath = path.join(await tempFolder(cleanup, "mb-gateway-"), "gateway.sock");
  let gateway = null;
  cleanup.after(() => gateway?.close());
  gateway = await startGateway({ socketPath, standIns: new Map(standIns), ...options });
  return { gateway, socketPath };
}

// Bots' gateway (D-49, D-126): their computers' apps, their commands and their coding runs reach only public addresses
// through it.
// Each address is asked for through the gateway itself, as a bot's program asks: a meter that refuses every connection it
// is asked about stands where the gateway would connect, so a public address is seen let through the address check (the
// meter's refusal) without anything leaving this machine.
test("private, internal and this machine's addresses are refused; public ones get past the address check", async (context) => {
  const meter = { connection: async () => ({ status: "429 Too Many Requests", key: "minute", message: "Past the address check." }), add: () => null, close: async () => {} };
  const { socketPath } = await gatewayWith(context, [], { limits: { commandIn: 1024, commandOut: 1024 }, meter });
  const ask = (address) => askAt(socketPath, `CONNECT ${address.includes(":") ? `[${address}]` : address}:443 HTTP/1.1\r\n\r\n`);
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.1.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fec0::1", "fd00::1", "::ffff:10.1.2.3", "::ffff:127.0.0.1", "64:ff9b::a00:1", "64:ff9b:1::a00:1", "64:ff9b:1:ffff::1"]) {
    assert.equal(await ask(address), notPublic(address.includes(":") ? `[${address}]` : address), address);
  }
  for (const address of ["104.20.23.154", "8.8.8.8", "2606:4700::6812:179a", "::ffff:104.20.23.154"]) {
    assert.equal(await ask(address), refusal("429 Too Many Requests", "Past the address check."), address);
  }
});

test("the gateway refuses internal targets and mail ports before connecting", async (context) => {
  const { gateway, socketPath } = await gatewayWith(context, []);
  const ask = (request) => askAt(socketPath, request);
  assert.equal(await ask("CONNECT 127.0.0.1:5432 HTTP/1.1\r\nHost: 127.0.0.1:5432\r\n\r\n"), notPublic("127.0.0.1"));
  assert.equal(await ask("GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: 169.254.169.254\r\n\r\n"), notPublic("169.254.169.254"));
  assert.equal(await ask("CONNECT localhost:443 HTTP/1.1\r\n\r\n"), notPublic("localhost"));
  assert.equal(await ask("CONNECT smtp.example.com:25 HTTP/1.1\r\n\r\n"), refusal("403 Forbidden", "Mercbot's gateway doesn't connect to port 25."));
  assert.equal(await ask("GET /relative HTTP/1.1\r\n\r\n"), refusal("400 Bad Request", "Only proxy requests are accepted."));
  assert.equal(gateway.stats.refused, 4);
});

test("a CONNECT to a port no address has is refused as a bad target, and the gateway goes on serving", async (context) => {
  const { gateway, socketPath } = await gatewayWith(context, []);
  // A public address by number, so nothing is looked up; the refusal comes before any connection.
  for (const port of [0, 65536, 99999]) {
    assert.equal(
      await askAt(socketPath, `CONNECT 8.8.8.8:${port} HTTP/1.1\r\n\r\n`),
      "HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: 19\r\n\r\nBad CONNECT target.",
      String(port)
    );
  }
  assert.deepEqual([gateway.stats.connections, gateway.notes()], [0, ["Bad CONNECT target."]]);
  assert.equal(await askAt(socketPath, "CONNECT 127.0.0.1:5432 HTTP/1.1\r\n\r\n"), notPublic("127.0.0.1"), "it still answers");
});

test("a stand-in answers for its own public name and port only, and never for a mail port", async (context) => {
  // Its close is registered as it starts listening, before the gateway starts: a gateway that doesn't start must not
  // leave the stand-in listening, which keeps the file from ever ending.
  const { port } = (await listening(context, (socket) => socket.end("the stand-in\n"))).address();
  const { socketPath } = await gatewayWith(context, [["web.example.test:443", { address: "127.0.0.1", port }], ["mail.example.test:587", { address: "127.0.0.1", port }]]);
  assert.equal(await askAt(socketPath, "CONNECT web.example.test:443 HTTP/1.1\r\n\r\n"), "HTTP/1.1 200 Connection Established\r\n\r\nthe stand-in\n");
  assert.equal(await askAt(socketPath, "CONNECT mail.example.test:587 HTTP/1.1\r\n\r\n"), refusal("403 Forbidden", "Mercbot's gateway doesn't connect to port 587."));
  assert.equal(await askAt(socketPath, `CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`), notPublic("127.0.0.1"), "its own address is still refused");
});

test("a plain http request reaches its host by its path alone, and only that request goes there", async (context) => {
  const heads = [];
  const standIn = await webStandIn(context, heads);
  const { socketPath } = await gatewayWith(context, [["web.example.test:80", { address: "127.0.0.1", port: standIn.address().port }]]);
  const answer = await askAt(socketPath, "GET http://web.example.test/page?x=1 HTTP/1.1\r\nHost: web.example.test\r\nConnection: keep-alive\r\nProxy-Connection: keep-alive\r\n\r\n");
  assert.match(answer, /^HTTP\/1\.1 200 OK[^]*ok$/u);
  assert.equal(heads[0], "GET /page?x=1 HTTP/1.1\r\nHost: web.example.test\r\nConnection: close\r\n\r\n");
});

test("a sandbox's gateway starts in a folder whose path is longer than a socket's may be, and leaves nothing there", async (context) => {
  // As a sandbox's folder is under a long TMPDIR, /var/lib/mercbot-server-work/tmp: well past 107 bytes.
  const dir = path.join(await tempFolder(context, "mb-gateway-long-"), "a".repeat(60), "b".repeat(60), "gateway");
  assert.ok(path.join(dir, "gateway.sock").length > 107);
  const gateway = await sandboxGateway(dir);
  // Reached as a sandbox reaches it, through its folder rather than by the whole path.
  const folder = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    assert.equal(await askAt(`/proc/self/fd/${folder.fd}/gateway.sock`, "CONNECT 10.0.0.1:80 HTTP/1.1\r\n\r\n"), notPublic("10.0.0.1"));
    assert.deepEqual((await readdir(dir)).sort(), ["forward.py", "gateway.sock", "mercbot-data.py"]);
    await gateway.close();
    assert.deepEqual((await readdir(dir)).sort(), ["forward.py", "mercbot-data.py"], "the socket goes with the gateway");
  } finally {
    await folder.close();
  }
});

/** CONNECTs to `target` through the gateway and reads to the end: { head, bytes } (bytes after the gateway's answer). */
const tunnelRead = (socketPath, target) => new Promise((resolve) => {
  const socket = net.connect(socketPath);
  let answer = Buffer.alloc(0);
  socket.on("data", (chunk) => (answer = Buffer.concat([answer, chunk])));
  socket.on("error", () => {});
  socket.on("close", () => {
    const end = answer.indexOf("\r\n\r\n");
    resolve({ head: answer.subarray(0, end).toString("latin1"), bytes: answer.length - end - 4, text: answer.toString("latin1") });
  });
  socket.write(`CONNECT ${target} HTTP/1.1\r\n\r\n`);
});

/** CONNECTs to `target` and sends `bytes` through, as fast as the tunnel takes them: resolves once it closes. */
const tunnelSend = (socketPath, target, bytes) => new Promise((resolve) => {
  const socket = net.connect(socketPath);
  let answered = false;
  socket.on("data", (chunk) => {
    if (answered || !chunk.toString("latin1").startsWith("HTTP/1.1 200")) return;
    answered = true;
    const piece = Buffer.alloc(64 * 1024, 1);
    let left = bytes;
    const more = () => {
      while (left > 0) {
        left -= piece.length;
        if (!socket.write(piece)) return socket.once("drain", more);
      }
      socket.end();
    };
    more();
  });
  socket.on("error", () => {});
  socket.on("close", resolve);
  socket.write(`CONNECT ${target} HTTP/1.1\r\n\r\n`);
});

const MB = 1024 ** 2;
const ROOMY = { commandIn: 64 * MB, commandOut: 64 * MB };

test("a command's connections end once it has received the most one command may, the next is refused, and the bot is told", async (context) => {
  const port = await sender(context, 3 * MB);
  const { gateway, socketPath } = await gatewayWith(context, [["files.example.test:443", { address: "127.0.0.1", port }]], {
    limits: { ...ROOMY, commandIn: MB }
  });
  const first = await tunnelRead(socketPath, "files.example.test:443");
  assert.match(first.head, /^HTTP\/1\.1 200/u);
  assert.ok(first.bytes < 3 * MB, `it was cut short (${first.bytes} bytes)`);
  assert.ok(first.bytes <= MB + 64 * 1024, `about the command's limit (${first.bytes} bytes)`);
  const said = "Mercbot's gateway ended this command's internet connections: it received 1 MB, the most one command may receive.";
  const next = await tunnelRead(socketPath, "files.example.test:443");
  assert.equal(next.text, `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(said)}\r\n\r\n${said}`);
  assert.deepEqual(gateway.notes(), [said], "said once, however often it refused");
  // The next command (a computer's session runs one after another) starts with nothing received.
  gateway.begin();
  assert.deepEqual(gateway.notes(), []);
  assert.match((await tunnelRead(socketPath, "files.example.test:443")).head, /^HTTP\/1\.1 200/u);
});

test("a command's connections end once it has sent the most one command may", async (context) => {
  const far = await reader(context);
  const { gateway, socketPath } = await gatewayWith(context, [["upload.example.test:443", { address: "127.0.0.1", port: far.port }]], {
    limits: { ...ROOMY, commandOut: MB }
  });
  await tunnelSend(socketPath, "upload.example.test:443", 4 * MB);
  // The far end's connection closed (the gateway ends it on cutting the command short, or passes the command's own end
  // on), so all that reached it is counted.
  await withinOrFail(far.closed, "the far end's connection closing", 5000);
  assert.ok(far.received() < 2 * MB, `it was cut short (${far.received()} bytes reached the far end)`);
  assert.deepEqual(gateway.notes(), ["Mercbot's gateway ended this command's internet connections: it sent 1 MB, the most one command may send."]);
});

test("a meter's refusal reaches the program as its status and words, and the bot as a note, with the gateway's own refusals", async (context) => {
  const port = await sender(context, 10);
  const slowDown = "Mercbot's gateway refused a connection: slow down. This bot opened 120 new internet connections this minute, the most a bot may; try again in 9 s.";
  let allowed = 1;
  const meter = {
    connection: async () => (allowed-- > 0 ? null : { status: "429 Too Many Requests", key: "minute", message: slowDown }),
    add: () => null,
    close: async () => {}
  };
  const { gateway, socketPath } = await gatewayWith(context, [["web.example.test:443", { address: "127.0.0.1", port }]], { limits: ROOMY, meter });
  assert.match((await tunnelRead(socketPath, "web.example.test:443")).head, /^HTTP\/1\.1 200/u);
  const refused = await tunnelRead(socketPath, "web.example.test:443");
  assert.equal(refused.text, refusal("429 Too Many Requests", slowDown));
  await tunnelRead(socketPath, "web.example.test:443");
  await tunnelRead(socketPath, "10.0.0.1:80");
  await tunnelRead(socketPath, "web.example.test:25");
  assert.deepEqual(gateway.notes(), [
    slowDown,
    "Mercbot's gateway doesn't connect to 10.0.0.1: it's not a public address.",
    "Mercbot's gateway doesn't connect to port 25."
  ]);
});

test("a meter that says the home's day is spent ends every connection the gateway has open", async (context) => {
  const port = await sender(context, 2 * MB);
  const spent = "Mercbot's gateway ended this command's internet connections: this home's commands have used 1 MB of internet today.";
  let counted = 0;
  const meter = { connection: async () => null, add: (received) => ((counted += received) > MB ? { passes: 0, ended: spent } : null), close: async () => {} };
  const { gateway, socketPath } = await gatewayWith(context, [["files.example.test:443", { address: "127.0.0.1", port }]], { limits: ROOMY, meter });
  const read = await tunnelRead(socketPath, "files.example.test:443");
  assert.ok(read.bytes < 2 * MB, `it was cut short (${read.bytes} bytes)`);
  assert.deepEqual(gateway.notes(), [spent]);
});

test("amounts of data read as people read them", () => {
  assert.equal(sizeText(2 * 1024 ** 3), "2 GB");
  assert.equal(sizeText(20 * 1024 ** 3), "20 GB");
  assert.equal(sizeText(1.5 * 1024 ** 3), "1.5 GB");
  assert.equal(sizeText(200 * MB), "200 MB");
  assert.equal(sizeText(12 * 1024), "12 KB");
  assert.equal(sizeText(5), "5 bytes");
});

// Mercbot's own tables for the bot's command that runs (D-183): the gateway answers data.mercbot itself, never
// connecting anywhere, while a command it serves runs, only for that command's token, and within its requests a minute.
test("the data host answers the running command's requests with its token, and nobody else's", async (context) => {
  const { gateway, socketPath } = await gatewayWith(context, []);
  const asked = [];
  const request = (head, body = "") => askAt(socketPath, `${head}\r\nHost: data.mercbot\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  const token = "a".repeat(48);
  const notRunning = dataAnswer("503 Service Unavailable", { error: "Mercbot's tables are reachable only while the bot's command runs." });
  assert.equal(await request(`GET http://data.mercbot/tables HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}`), notRunning);

  gateway.serve({
    token,
    handle: async (given) => {
      asked.push(given);
      return given.method === "GET" ? { status: 200, text: "id,name\r\n1,Ann\r\n" } : { status: 200, json: { imported: 2 } };
    }
  });
  assert.match(await request(`GET http://data.mercbot/tables/people/export?where=x HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}`), /^HTTP\/1\.1 200 OK[^]*text\/csv[^]*1,Ann/u);
  const csv = `name\n${"Ann\n".repeat(30000)}`;
  assert.match(await request(`POST http://data.mercbot/tables/people/import?check=1 HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}`, csv), /^HTTP\/1\.1 200 OK[^]*\{"imported":2\}/u);
  assert.deepEqual(asked.map(({ method, path: where, query }) => [method, where, query]), [["GET", "/tables/people/export", { where: "x" }], ["POST", "/tables/people/import", { check: "1" }]]);
  assert.equal(asked[1].body, csv, "the whole body, however it arrives");

  const wrongToken = dataAnswer("403 Forbidden", { error: "That isn't this command's token." });
  assert.equal(await request("GET http://data.mercbot/tables HTTP/1.1\r\nX-Mercbot-Data-Token: wrong"), wrongToken);
  assert.equal(await request("GET http://data.mercbot/tables HTTP/1.1"), wrongToken);
  assert.equal(await askAt(socketPath, "CONNECT data.mercbot:80 HTTP/1.1\r\n\r\n"), refusal("403 Forbidden", "data.mercbot is reached with http://, never through CONNECT."));
  assert.equal(await request(`POST http://data.mercbot/x HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}\r\nTransfer-Encoding: chunked`), dataAnswer("411 Length Required", { error: "Send the file with its length." }));
  assert.equal(asked.length, 2, "refused requests never reach the handler");

  gateway.begin();
  assert.equal(await request(`GET http://data.mercbot/tables HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}`), notRunning, "the next command isn't served with this one's token");
});

test("the data host tells a command sending too many requests a minute to slow down", async (context) => {
  const { gateway, socketPath } = await gatewayWith(context, []);
  gateway.serve({ token: "t0ken", handle: async () => ({ status: 200, json: {} }) });
  const answers = [];
  for (let index = 0; index < 61; index += 1) {
    answers.push(await askAt(socketPath, "GET http://data.mercbot/tables HTTP/1.1\r\nHost: data.mercbot\r\nX-Mercbot-Data-Token: t0ken\r\n\r\n"));
  }
  assert.equal(answers.filter((answer) => answer.startsWith("HTTP/1.1 200")).length, 60);
  assert.equal(answers[60], dataAnswer("429 Too Many Requests", { error: "More than 60 requests a minute: send fewer, bigger files." }));
});

test("mercbot-data, as a command runs it, asks the data host through the proxy and says what it answered", async (context) => {
  const { gateway, socketPath } = await gatewayWith(context, []);
  // The sandbox's forwarder, here: 127.0.0.1's port leads to the gateway's socket.
  const forwarder = await listening(context, (client) => {
    const upstream = net.connect(socketPath);
    client.pipe(upstream).pipe(client);
    client.on("error", () => {});
    upstream.on("error", () => {});
  });
  const dir = await tempFolder(context, "mb-data-");
  const script = path.join(dir, "mercbot-data.py");
  await writeText(script, MERCBOT_DATA);
  await writeText(path.join(dir, "people.csv"), "name\nAnn\nBo\n");
  const asked = [];
  gateway.serve({
    token: "the-token",
    handle: async (request) => {
      asked.push([request.method, request.path, request.query, request.body]);
      if (request.path.endsWith("/export")) return { status: 200, text: "id,name\r\n1,Ann\r\n" };
      if (request.query.check) return { status: 200, json: { checked: 2, errors: [] } };
      return { status: 403, json: { error: "The person you work for may read people but not change it, so nothing was added or changed." } };
    }
  });
  const proxy = `http://127.0.0.1:${forwarder.address().port}`;
  const env = { PATH: process.env.PATH, http_proxy: proxy, HTTP_PROXY: proxy, MERCBOT_DATA_TOKEN: "the-token" };
  const mercbotData = (...args) => promisify(execFile)("python3", ["-I", script, ...args], { cwd: dir, env })
    .then(({ stdout }) => ({ code: 0, stdout, stderr: "" }), (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));

  const exported = await mercbotData("export", "people", "--where", "name == \"Ann\"", "-o", "out.csv");
  assert.equal(exported.code, 0, exported.stderr);
  assert.equal(await readFileText(path.join(dir, "out.csv"), "utf8"), "id,name\r\n1,Ann\r\n");
  const checked = await mercbotData("import", "people", "people.csv", "--check");
  assert.deepEqual([checked.code, JSON.parse(checked.stdout).checked], [0, 2]);
  const refused = await mercbotData("import", "people", "people.csv");
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /^mercbot-data: The person you work for may read people but not change it/u);
  assert.deepEqual(asked, [
    ["GET", "/tables/people/export", { where: 'name == "Ann"' }, ""],
    ["POST", "/tables/people/import", { file: "people.csv", check: "1" }, "name\nAnn\nBo\n"],
    ["POST", "/tables/people/import", { file: "people.csv" }, "name\nAnn\nBo\n"]
  ]);
  const elsewhere = await promisify(execFile)("python3", ["-I", script, "tables"], { cwd: dir, env: { ...env, MERCBOT_DATA_TOKEN: "" } }).catch((error) => error);
  assert.deepEqual([elsewhere.code, elsewhere.stderr], [2, "mercbot-data works only in a bot's own command (run_command), not in one another bot asked for.\n"], "without a command's token, it says where it works");
});

// This server's own rclone reaches a home's WebDAV storage through a gateway of its own where private addresses are off
// (D-208, remoteMounts.js): one on this machine's loopback, since rclone takes a proxy only by address, which serves only
// requests carrying its key, so nothing else on the machine uses it.
test("a gateway on loopback with a key serves only requests carrying the key, and still refuses private targets", async (context) => {
  const heads = [];
  const standIn = await webStandIn(context, heads);
  let gateway = null;
  context.after(() => gateway?.close());
  gateway = await startGateway({
    loopback: true, key: "the-key", standIns: new Map([["dav.example.test:80", { address: "127.0.0.1", port: standIn.address().port }]])
  });
  const ask = (request) => askAt({ port: gateway.port, host: "127.0.0.1" }, request);
  const basic = (pair) => `Proxy-Authorization: Basic ${Buffer.from(pair).toString("base64")}\r\n`;
  const refusedKey = "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"mercbot\"\r\n" +
    "Content-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: 29\r\n\r\nThat isn't this gateway's key.";
  for (const proof of ["", basic("mercbot:another-key"), basic("mercbot:the-key-"), "Proxy-Authorization: Bearer the-key\r\n"]) {
    assert.equal(await ask(`GET http://dav.example.test/dav/ HTTP/1.1\r\nHost: dav.example.test\r\n${proof}\r\n`), refusedKey, proof || "no key");
    assert.equal(await ask(`CONNECT dav.example.test:80 HTTP/1.1\r\n${proof}\r\n`), refusedKey, proof || "no key");
  }
  assert.deepEqual(heads, [], "nothing without the key reached the storage");
  assert.match(await ask(`GET http://dav.example.test/dav/ HTTP/1.1\r\nHost: dav.example.test\r\n${basic("mercbot:the-key")}\r\n`), /^HTTP\/1\.1 200 OK[^]*ok$/u);
  assert.equal(heads[0], "GET /dav/ HTTP/1.1\r\nHost: dav.example.test\r\nConnection: close\r\n\r\n", "the key goes no further than the gateway");
  assert.equal(await ask(`PROPFIND http://127.0.0.1:${standIn.address().port}/dav/ HTTP/1.1\r\n${basic("mercbot:the-key")}\r\n`), notPublic("127.0.0.1"));
  assert.equal(await ask(`CONNECT localhost:443 HTTP/1.1\r\n${basic("mercbot:the-key")}\r\n`), notPublic("localhost"));
  assert.equal(gateway.stats.notPublic, 2);
  assert.equal(heads.length, 1);
});

// On a server that listens on a Unix socket (D-268), whose host lets it bind no TCP port, rclone reaches a home's
// WebDAV storage through a gateway's socket of its own (rclone's `unix_socket`): every connection goes to that storage's
// host and port, once its address is checked public, byte for byte, and the gateway binds no TCP port.
test("a storage's gateway on a socket takes every connection to the storage alone, once its address is public, and binds no TCP port", async (context) => {
  const heads = [];
  const standIn = await webStandIn(context, heads);
  const binds = [];
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function listenNoted(...args) {
    binds.push(typeof args[0] === "string" ? "socket" : "tcp");
    return listen.apply(this, args);
  };
  let opened;
  try {
    opened = await gatewayWith(context, [["dav.example.test:80", { address: "127.0.0.1", port: standIn.address().port }]], {
      storage: { host: "dav.example.test", port: 80 }
    });
  } finally {
    net.Server.prototype.listen = listen;
  }
  const { gateway, socketPath } = opened;
  assert.deepEqual(binds, ["socket"]);
  assert.equal(gateway.port, null);
  // rclone speaks to it as to the storage itself: its request goes there as it is.
  const request = "PROPFIND /Mercbot HTTP/1.1\r\nHost: dav.example.test\r\nDepth: 1\r\n\r\n";
  assert.match(await askAt(socketPath, request), /^HTTP\/1\.1 200 OK[^]*ok$/u);
  assert.deepEqual(heads, [request]);
  assert.deepEqual([gateway.stats.connections, gateway.stats.notPublic], [1, 0]);

  // A storage whose name leads to a private address is reached by none of its connections.
  const { gateway: toPrivate, socketPath: privateSocket } = await gatewayWith(context, [], { storage: { host: "localhost", port: standIn.address().port } });
  assert.equal(await askAt(privateSocket, request), "");
  assert.deepEqual([toPrivate.stats.connections, toPrivate.stats.notPublic], [0, 1]);
  assert.equal(heads.length, 1);
});
