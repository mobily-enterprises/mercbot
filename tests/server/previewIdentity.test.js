import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { executeManagedPreviewIdentityRequest } from "@jskit-ai/auth-web/server/managedPreviewIdentity";
import { SINGLE_USER_EMAIL } from "../../packages/account/src/server/thisCopy.js";
import { loadKey } from "../../packages/single-user/src/server/key.js";
import { openWithKey } from "../../packages/single-user/src/server/previewIdentity.js";

// Vibe64's Preview opens a person's own copy (D-81) with its key, as `mercbot open` does (tools/preview-identity), and
// closes it again; singleUser.integration.test.js does the same against a real copy.
const PROTOCOL = "vibe64.preview-identity.command.v1";
const ORIGIN = "http://127.0.0.1:3001";
const ask = (operation, email) => ({
  operation,
  protocol: PROTOCOL,
  requestId: `request-${operation}`,
  ...(email ? { subject: { kind: "selector", selector: { type: "email", value: email } } } : {}),
  target: { origin: ORIGIN }
});

test("the Preview opens the copy with its key as its one person, and closes it by taking the key's cookie away", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mercbot-preview-identity-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { MERCBOT_DATA_DIR: dir };
  const key = loadKey(env);
  const opened = ["mercbot_key=k; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict", "session=s; Path=/; HttpOnly"];
  const asked = [];
  let status = 200;
  const fetchImpl = async (url, init) => {
    asked.push([url, init]);
    const headers = new Headers();
    for (const cookie of opened) headers.append("set-cookie", cookie);
    return new Response("Open Mercbot", { status, headers });
  };
  const run = (request) => executeManagedPreviewIdentityRequest(request, { protocol: PROTOCOL, fetchImpl, exchange: openWithKey(env) });

  const signedIn = await run(ask("login-as", "You@Mercbot.localhost"));
  assert.deepEqual([signedIn.ok, signedIn.signedOut, signedIn.identity?.email, signedIn.setCookie], [true, false, SINGLE_USER_EMAIL, opened]);
  assert.deepEqual(asked, [[`${ORIGIN}/open?key=${key}`, { redirect: "manual" }]]);

  const signedOut = await run(ask("logout"));
  assert.deepEqual([signedOut.ok, signedOut.signedOut, signedOut.identity], [true, true, null]);
  assert.deepEqual(signedOut.setCookie, ["mercbot_key=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"]);

  // Anyone else is refused before the copy is asked.
  const someone = await run(ask("login-as", "someone@example.com"));
  assert.deepEqual([someone.ok, someone.code, someone.statusCode, someone.setCookie], [false, "mercbot_one_person", 404, []]);
  assert.equal(asked.length, 1);

  // A copy that doesn't take the key (another copy's data folder, or a key just replaced) is reported, with nothing for
  // the browser.
  status = 401;
  const turnedBack = await run(ask("login-as", SINGLE_USER_EMAIL));
  assert.deepEqual([turnedBack.ok, turnedBack.code, turnedBack.statusCode, turnedBack.setCookie], [false, "mercbot_not_opened", 502, []]);
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** tools/preview-identity run as the host runs it, with the copy's data folder and one request; answers its reply. */
function previewIdentityCommand(dataFolder, request) {
  return new Promise((resolve, reject) => {
    const command = spawn(process.execPath, ["tools/preview-identity", dataFolder], {
      cwd: ROOT,
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
      stdio: ["pipe", "pipe", "inherit"]
    });
    let output = "";
    command.stdout.on("data", (chunk) => {
      output += chunk;
    });
    command.once("error", reject);
    command.once("exit", () => resolve(JSON.parse(output)));
    command.stdin.end(JSON.stringify(request));
  });
}

test("the Preview's command sends the copy's key only to this computer or the host's own launch address", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mercbot-preview-command-"));
  const asked = [];
  const copy = http.createServer((request, response) => {
    asked.push(request.url);
    response.writeHead(200, { "set-cookie": "mercbot_key=k; Path=/; HttpOnly; SameSite=Strict" }).end("Open Mercbot");
  });
  await new Promise((resolve) => copy.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    copy.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const key = loadKey({ MERCBOT_DATA_DIR: dir });
  const signIn = (origin) => ({ ...ask("login-as", SINGLE_USER_EMAIL), target: { origin } });

  // Nowhere else: another host, the host's launch name inside another name, or this computer over https.
  for (const origin of ["http://mercbot.invalid", "http://vibe64-launch-0123456789ab.invalid", "http://x.vibe64-launch-0123456789ab.invalid", `https://127.0.0.1:${copy.address().port}`]) {
    const refused = await previewIdentityCommand(dir, signIn(origin));
    assert.deepEqual([refused.ok, refused.code], [false, "jskit_managed_preview_identity_target_invalid"], origin);
  }
  assert.deepEqual(asked, []);

  const opened = await previewIdentityCommand(dir, signIn(`http://127.0.0.1:${copy.address().port}`));
  assert.equal(opened.ok, true);
  assert.deepEqual(asked, [`/open?key=${key}`]);
});
