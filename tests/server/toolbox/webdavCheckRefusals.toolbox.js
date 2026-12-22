// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import net from "node:net";
import test from "node:test";
import { toolsDir } from "../../../packages/files/src/server/gvisor.js";
import { createRemoteMounts } from "../../../packages/files/src/server/remoteMounts.js";
import { tempFolder } from "../../support/tempFolder.mjs";
import { toolboxSkip } from "../../support/toolbox.mjs";

// A home's own WebDAV storage is checked before it's saved (remoteMounts.js check, D-80), by the toolbox's own rclone:
// one that turns its username and password down, and one Mercbot can't reach, are refused in words that say which.
// The storages are stand-ins on this machine, on ports the system picked: one answering every request 401 (or 403), as
// a WebDAV server does to a wrong password, and one dropping every connection as it comes.
const ENV = { PATH: process.env.PATH, MERCBOT_TOOLS_DIR: toolsDir(process.env), MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
const SKIP = toolboxSkip(["rclone"]);

/** A server listening on loopback, closed when the test ends: its address, at `folder`. */
async function listening(context, server, folder = "/dav/") {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}${folder}`;
}

/** The check of `url` with a username and password, on a server's mounts of its own. */
async function check(context, url) {
  const mounts = createRemoteMounts({ env: ENV, dataDir: await tempFolder(context, "mercbot-webdav-check-") });
  context.after(() => mounts.closeAll());
  return mounts.check({ kind: "webdav", url, user: "pat", password: "wrong-password", vendor: "other" });
}

const said = (error) => ({ status: error.status, code: error.code, message: error.message });

test("a WebDAV storage that turns the username and password down (401 or 403) is refused, saying so", { skip: SKIP }, async (context) => {
  for (const status of [401, 403]) {
    const url = await listening(context, createServer((request, response) => {
      request.resume();
      response.writeHead(status, { "www-authenticate": 'Basic realm="dav"' }).end();
    }));
    await assert.rejects(check(context, url), (error) => {
      assert.deepEqual(said(error), { status: 400, code: "files_storage_sign_in_refused", message: "The storage turned down that username and password." }, String(status));
      return true;
    });
  }
});

test("a WebDAV storage Mercbot can't reach is refused, asking to check its address", { skip: SKIP }, async (context) => {
  const url = await listening(context, net.createServer((socket) => socket.destroy()));
  await assert.rejects(check(context, url), (error) => {
    assert.deepEqual(said(error), { status: 400, code: "files_storage_unreachable", message: "Mercbot couldn't reach that storage. Check the address." });
    return true;
  });
});

// rclone's error line names the address it couldn't reach, so its port or folder may hold "401" or "403": only rclone's
// own answer at the line's end says whether the storage turned the sign-in down.
test("a WebDAV storage Mercbot can't reach, with 401 in its address, is refused as unreachable, not as a refused sign-in", { skip: SKIP }, async (context) => {
  const url = await listening(context, net.createServer((socket) => socket.destroy()), "/dav/room-401/");
  await assert.rejects(check(context, url), (error) => {
    assert.deepEqual(said(error), { status: 400, code: "files_storage_unreachable", message: "Mercbot couldn't reach that storage. Check the address." });
    return true;
  });
});
