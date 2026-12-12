import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { executeManagedPreviewIdentityRequest } from "@jskit-ai/auth-web/server/managedPreviewIdentity";
import { SINGLE_USER_EMAIL } from "../../packages/account/src/server/thisCopy.js";
import { loadKey } from "../../packages/single-user/src/server/key.js";
import { PREVIEW_HOSTNAMES, openWithKey } from "../../packages/single-user/src/server/previewIdentity.js";
import { tempFolder } from "../support/tempFolder.mjs";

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
  const dir = await tempFolder(t, "mercbot-preview-identity-");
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

/** The Preview's sign-in at `origin`, as tools/preview-identity runs it, in this process: the copy's answers kept. */
async function signInAt(t, origin) {
  const dir = await tempFolder(t, "mercbot-preview-origin-");
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    return new Response("Open Mercbot", { status: 200, headers: { "set-cookie": "mercbot_key=k; Path=/; HttpOnly; SameSite=Strict" } });
  };
  const answer = await executeManagedPreviewIdentityRequest({ ...ask("login-as", SINGLE_USER_EMAIL), target: { origin } }, {
    protocol: PROTOCOL,
    fetchImpl,
    localHostnames: PREVIEW_HOSTNAMES,
    exchange: openWithKey({ MERCBOT_DATA_DIR: dir })
  });
  return { answer, asked, key: loadKey({ MERCBOT_DATA_DIR: dir }) };
}

test("the Preview sends the copy's key nowhere but this computer or the host's own launch address", async (t) => {
  // Another host, the host's launch name inside another name or with more to it, or this computer over https.
  for (const origin of ["http://mercbot.invalid", "http://vibe64-launch-0123456789ab.invalid", "http://x.vibe64-launch-0123456789ab", "http://vibe64-launch-0123456789abc", "https://127.0.0.1:3001"]) {
    const { answer, asked } = await signInAt(t, origin);
    assert.deepEqual([answer.ok, answer.code, answer.statusCode, asked], [false, "jskit_managed_preview_identity_target_invalid", 400, []], origin);
  }
});

test("the Preview opens the copy at the host's own launch address with its key", async (t) => {
  const { answer, asked, key } = await signInAt(t, "http://vibe64-launch-0123456789ab:3001");
  assert.deepEqual([answer.ok, asked], [true, [`http://vibe64-launch-0123456789ab:3001/open?key=${key}`]]);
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

// The command's own wiring (its data folder, protocol, hostnames and exchange); the addresses it refuses are the tests
// above, in this process.
test("the Preview's command opens the copy on this computer with the key of the data folder it is given", async (t) => {
  const dir = await tempFolder(t, "mercbot-preview-command-");
  const asked = [];
  const copy = http.createServer((request, response) => {
    asked.push(request.url);
    response.writeHead(200, { "set-cookie": "mercbot_key=k; Path=/; HttpOnly; SameSite=Strict" }).end("Open Mercbot");
  });
  await new Promise((resolve) => copy.listen(0, "127.0.0.1", resolve));
  t.after(() => copy.close());
  const key = loadKey({ MERCBOT_DATA_DIR: dir });
  const opened = await previewIdentityCommand(dir, { ...ask("login-as", SINGLE_USER_EMAIL), target: { origin: `http://127.0.0.1:${copy.address().port}` } });
  assert.deepEqual([opened.ok, opened.setCookie, asked], [true, ["mercbot_key=k; Path=/; HttpOnly; SameSite=Strict"], [`/open?key=${key}`]]);
});
