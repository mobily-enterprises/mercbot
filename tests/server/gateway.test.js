import assert from "node:assert/strict";
import { constants } from "node:fs";
import { mkdtemp, open, readFile as readFileText, readdir, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { writeFile as writeText } from "node:fs/promises";
import { promisify } from "node:util";
import { __testables, sandboxGateway, sizeText, startGateway } from "../../packages/files/src/server/gateway.js";
import { MERCBOT_DATA } from "../../packages/files/src/server/mercbotData.js";

const { blocked } = __testables;

// Bots' gateway (D-49, D-126): their computers' apps, their commands and their coding runs reach only public addresses
// through it.
test("private, internal and this machine's addresses are blocked; public ones aren't", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.1.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::1", "::ffff:10.1.2.3", "::ffff:127.0.0.1", "64:ff9b::a00:1", "64:ff9b:1::a00:1", "64:ff9b:1:ffff::1"]) {
    assert.equal(blocked(address), true, address);
  }
  for (const address of ["104.20.23.154", "8.8.8.8", "2606:4700::6812:179a", "::ffff:104.20.23.154"]) assert.equal(blocked(address), false, address);
});

test("the gateway refuses internal targets and mail ports before connecting", async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-gateway-"));
  let gateway = null;
  context.after(async () => {
    await gateway?.close();
    await rm(dir, { recursive: true, force: true });
  });
  gateway = await startGateway({ socketPath: path.join(dir, "gateway.sock") });
  const ask = (request) => new Promise((resolve) => {
    const socket = net.connect(path.join(dir, "gateway.sock"));
    let answer = "";
    socket.on("data", (chunk) => (answer += chunk));
    socket.on("close", () => resolve(answer));
    socket.write(request);
  });
  assert.match(await ask("CONNECT 127.0.0.1:5432 HTTP/1.1\r\nHost: 127.0.0.1:5432\r\n\r\n"), /^HTTP\/1\.1 403[^]*not a public address/u);
  assert.match(await ask("GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: 169.254.169.254\r\n\r\n"), /^HTTP\/1\.1 403/u);
  assert.match(await ask("CONNECT localhost:443 HTTP/1.1\r\n\r\n"), /^HTTP\/1\.1 403/u);
  assert.match(await ask("CONNECT smtp.example.com:25 HTTP/1.1\r\n\r\n"), /^HTTP\/1\.1 403[^]*port 25/u);
  assert.match(await ask("GET /relative HTTP/1.1\r\n\r\n"), /^HTTP\/1\.1 400/u);
  assert.equal(gateway.stats.refused, 4);
});

test("a CONNECT to a port no address has is refused as a bad target, and the gateway goes on serving", async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-gateway-"));
  let gateway = null;
  context.after(async () => {
    await gateway?.close();
    await rm(dir, { recursive: true, force: true });
  });
  const socketPath = path.join(dir, "gateway.sock");
  gateway = await startGateway({ socketPath });
  // A public address by number, so nothing is looked up; the refusal comes before any connection.
  for (const port of [0, 65536, 99999]) {
    assert.equal(
      await askAt(socketPath, `CONNECT 8.8.8.8:${port} HTTP/1.1\r\n\r\n`),
      "HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: 19\r\n\r\nBad CONNECT target.",
      String(port)
    );
  }
  assert.deepEqual([gateway.stats.connections, gateway.notes()], [0, ["Bad CONNECT target."]]);
  assert.match(await askAt(socketPath, "CONNECT 127.0.0.1:5432 HTTP/1.1\r\n\r\n"), /^HTTP\/1\.1 403[^]*not a public address/u, "it still answers");
});

/** Sends `request` to a gateway's socket and resolves to all it answers. */
const askAt = (socketPath, request) => new Promise((resolve) => {
  const socket = net.connect(socketPath);
  let answer = "";
  socket.on("data", (chunk) => (answer += chunk));
  socket.on("close", () => resolve(answer));
  socket.on("error", (error) => resolve(`error ${error.code}`));
  socket.write(request);
});

test("a stand-in answers for its own public name and port only, and never for a mail port", async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-gateway-"));
  const standIn = net.createServer((socket) => socket.end("the stand-in\n"));
  await new Promise((resolve) => standIn.listen(0, "127.0.0.1", resolve));
  const { port } = standIn.address();
  const socketPath = path.join(dir, "gateway.sock");
  // Put away before the gateway starts: one that doesn't start must not leave the stand-in listening, which keeps the
  // file from ever ending.
  let gateway = null;
  context.after(async () => {
    await gateway?.close();
    await new Promise((resolve) => standIn.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  gateway = await startGateway({
    socketPath,
    standIns: new Map([["web.example.test:443", { address: "127.0.0.1", port }], ["mail.example.test:587", { address: "127.0.0.1", port }]])
  });
  assert.equal(await askAt(socketPath, "CONNECT web.example.test:443 HTTP/1.1\r\n\r\n"), "HTTP/1.1 200 Connection Established\r\n\r\nthe stand-in\n");
  assert.match(await askAt(socketPath, "CONNECT mail.example.test:587 HTTP/1.1\r\n\r\n"), /^HTTP\/1\.1 403[^]*port 587/u);
  assert.match(await askAt(socketPath, `CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 403[^]*not a public address/u, "its own address is still refused");
});

test("a plain http request reaches its host by its path alone, and only that request goes there", async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-gateway-"));
  const heads = [];
  const standIn = net.createServer((socket) => socket.once("data", (chunk) => {
    heads.push(chunk.toString("latin1"));
    socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
  }));
  await new Promise((resolve) => standIn.listen(0, "127.0.0.1", resolve));
  const socketPath = path.join(dir, "gateway.sock");
  let gateway = null;
  context.after(async () => {
    await gateway?.close();
    await new Promise((resolve) => standIn.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  gateway = await startGateway({ socketPath, standIns: new Map([["web.example.test:80", { address: "127.0.0.1", port: standIn.address().port }]]) });
  const answer = await askAt(socketPath, "GET http://web.example.test/page?x=1 HTTP/1.1\r\nHost: web.example.test\r\nConnection: keep-alive\r\nProxy-Connection: keep-alive\r\n\r\n");
  assert.match(answer, /^HTTP\/1\.1 200 OK[^]*ok$/u);
  assert.equal(heads[0], "GET /page?x=1 HTTP/1.1\r\nHost: web.example.test\r\nConnection: close\r\n\r\n");
});

test("a sandbox's gateway starts in a folder whose path is longer than a socket's may be, and leaves nothing there", async (context) => {
  // As a sandbox's folder is under a long TMPDIR, /var/lib/mercbot-server-work/tmp: well past 107 bytes.
  const root = await mkdtemp(path.join(os.tmpdir(), "mb-gateway-long-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, "a".repeat(60), "b".repeat(60), "gateway");
  assert.ok(path.join(dir, "gateway.sock").length > 107);
  const gateway = await sandboxGateway(dir);
  // Reached as a sandbox reaches it, through its folder rather than by the whole path.
  const folder = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    assert.match(await askAt(`/proc/self/fd/${folder.fd}/gateway.sock`, "CONNECT 10.0.0.1:80 HTTP/1.1\r\n\r\n"), /^HTTP\/1\.1 403[^]*not a public address/u);
    assert.deepEqual((await readdir(dir)).sort(), ["forward.py", "gateway.sock", "mercbot-data.py"]);
    await gateway.close();
    assert.deepEqual((await readdir(dir)).sort(), ["forward.py", "mercbot-data.py"], "the socket goes with the gateway");
  } finally {
    await folder.close();
  }
});

/** A stand-in that sends `bytes` to whoever connects, then ends. */
async function sender(context, bytes) {
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.end(Buffer.alloc(bytes, 7));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

/** A stand-in that reads all it's sent: `received()` is how much. */
async function reader(context) {
  let got = 0;
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", (chunk) => (got += chunk.length));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.address().port, received: () => got };
}

/** A gateway in a folder of the test's own, with these stand-ins and options. */
async function gatewayWith(context, standIns, options = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-gateway-"));
  const socketPath = path.join(dir, "gateway.sock");
  let gateway = null;
  context.after(async () => {
    await gateway?.close();
    await rm(dir, { recursive: true, force: true });
  });
  gateway = await startGateway({ socketPath, standIns: new Map(standIns), ...options });
  return { gateway, socketPath };
}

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
  // jskit-test: fixed-wait - the window in which more of the command's bytes would reach the far end, had the gateway not cut it short
  await new Promise((resolve) => setTimeout(resolve, 50));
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
  assert.match(refused.text, /^HTTP\/1\.1 429 Too Many Requests\r\n[^]*\r\n\r\nMercbot's gateway refused a connection: slow down\./u);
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
  const meter = { connection: async () => null, add: (received) => ((counted += received) > MB ? spent : null), close: async () => {} };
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
  assert.match(await request(`GET http://data.mercbot/tables HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}`), /^HTTP\/1\.1 503[^]*only while the bot's command runs/u);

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

  assert.match(await request("GET http://data.mercbot/tables HTTP/1.1\r\nX-Mercbot-Data-Token: wrong"), /^HTTP\/1\.1 403/u);
  assert.match(await request("GET http://data.mercbot/tables HTTP/1.1"), /^HTTP\/1\.1 403/u);
  assert.match(await askAt(socketPath, "CONNECT data.mercbot:80 HTTP/1.1\r\n\r\n"), /^HTTP\/1\.1 403[^]*never through CONNECT/u);
  assert.match(await request(`POST http://data.mercbot/x HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}\r\nTransfer-Encoding: chunked`), /^HTTP\/1\.1 411/u);
  assert.equal(asked.length, 2, "refused requests never reach the handler");

  gateway.begin();
  assert.match(await request(`GET http://data.mercbot/tables HTTP/1.1\r\nX-Mercbot-Data-Token: ${token}`), /^HTTP\/1\.1 503/u, "the next command isn't served with this one's token");
});

test("the data host tells a command sending too many requests a minute to slow down", async (context) => {
  const { gateway, socketPath } = await gatewayWith(context, []);
  gateway.serve({ token: "t0ken", handle: async () => ({ status: 200, json: {} }) });
  const answers = [];
  for (let index = 0; index < 61; index += 1) {
    answers.push(await askAt(socketPath, "GET http://data.mercbot/tables HTTP/1.1\r\nHost: data.mercbot\r\nX-Mercbot-Data-Token: t0ken\r\n\r\n"));
  }
  assert.equal(answers.filter((answer) => answer.startsWith("HTTP/1.1 200")).length, 60);
  assert.match(answers[60], /^HTTP\/1\.1 429[^]*fewer, bigger files/u);
});

test("mercbot-data, as a command runs it, asks the data host through the proxy and says what it answered", async (context) => {
  const { gateway, socketPath } = await gatewayWith(context, []);
  // The sandbox's forwarder, here: 127.0.0.1's port leads to the gateway's socket.
  const forwarder = net.createServer((client) => {
    const upstream = net.connect(socketPath);
    client.pipe(upstream).pipe(client);
    client.on("error", () => {});
    upstream.on("error", () => {});
  });
  await new Promise((resolve) => forwarder.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => forwarder.close(resolve)));
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-data-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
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
  const standIn = net.createServer((socket) => socket.once("data", (chunk) => {
    heads.push(chunk.toString("latin1"));
    socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
  }));
  await new Promise((resolve) => standIn.listen(0, "127.0.0.1", resolve));
  let gateway = null;
  context.after(async () => {
    await gateway?.close();
    await new Promise((resolve) => standIn.close(resolve));
  });
  gateway = await startGateway({
    loopback: true, key: "the-key", standIns: new Map([["dav.example.test:80", { address: "127.0.0.1", port: standIn.address().port }]])
  });
  const ask = (request) => new Promise((resolve) => {
    const socket = net.connect(gateway.port, "127.0.0.1");
    let answer = "";
    socket.on("data", (chunk) => (answer += chunk));
    socket.on("close", () => resolve(answer));
    socket.on("error", (error) => resolve(`error ${error.code}`));
    socket.write(request);
  });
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
  assert.match(await ask(`PROPFIND http://127.0.0.1:${standIn.address().port}/dav/ HTTP/1.1\r\n${basic("mercbot:the-key")}\r\n`), /^HTTP\/1\.1 403[^]*not a public address/u);
  assert.match(await ask(`CONNECT localhost:443 HTTP/1.1\r\n${basic("mercbot:the-key")}\r\n`), /^HTTP\/1\.1 403[^]*not a public address/u);
  assert.equal(gateway.stats.notPublic, 2);
  assert.equal(heads.length, 1);
});
