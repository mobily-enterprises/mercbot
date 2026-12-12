import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs, { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { PICTURE, browser } from "../support/browser.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Profile pictures on the real server (D-19): JSKIT's avatar routes save and read them on Mercbot's
// shared files volume, a picture JSKIT kept in its own folder before moves over when it's next
// shown, and a server without its volume saves none. The server reads its database as it starts,
// so this file runs on its own copy of TEST_DB_NAME (npm test, `jskit test --databases`). One server for the file;
// each test signs up a person of its own. How the volume keeps pictures is proved in profilePictures.test.js; these
// prove the real server's routes reach it, and that the folder pictures move from is the one JSKIT kept them in.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

let dir;
let files;
let jskitStorage;
let app;

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mercbot-pictures-"));
  files = path.join(dir, "files");
  jskitStorage = path.join(dir, "storage");
  await fs.mkdir(files);
  await fs.writeFile(path.join(files, ".mercbot-files"), "");
  app = await createServer({
    runtimeEnv: {
      ...testServerEnv(),
      AUTH_LOCAL_SESSION_SECRET: "profile-pictures-test-only-secret",
      AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
      DB_CLIENT: "pg",
      HOST: "127.0.0.1",
      NODE_ENV: "test",
      APP_ENV: "test",
      PORT: "0",
      SERVER_SURFACE: "all",
      MERCBOT_FILES_DIR: files,
      JSKIT_STORAGE_FS_BASE_PATH: jskitStorage
    }
  });
});

after(async () => {
  await app?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** Someone signed up, with a picture saved: their session, and where the volume and JSKIT's own folder keep it. */
async function withPicture() {
  const request = browser(app);
  assert.equal((await request("GET", "/api/session")).status, 200);
  const signedUp = await request("POST", "/api/register", { json: { email: `pictures-${randomUUID()}@example.test`, password: "Pictures-test-password-2026!" } });
  assert.equal(signedUp.status, 201, JSON.stringify(signedUp.body));
  const folder = path.join(files, "profile-pictures");
  const earlier = existsSync(folder) ? await fs.readdir(folder) : [];
  const uploaded = await request("POST", "/api/settings/profile/avatar", { upload: ["avatar", "me.png", "image/png", PICTURE] });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
  const [person] = (await fs.readdir(folder)).filter((name) => !earlier.includes(name));
  return { request, onVolume: path.join(folder, person, "avatar"), inJskit: path.join(jskitStorage, "users", "avatars", person, "avatar") };
}

test("a profile picture is saved on the files volume, not in JSKIT's own folder on the server's disk", async () => {
  const { onVolume, inJskit } = await withPicture();
  assert.deepEqual(await fs.readFile(onVolume), PICTURE);
  assert.equal(existsSync(inJskit), false);
});

test("a profile picture is shown from the files volume", async () => {
  const { request } = await withPicture();
  const shown = await request("GET", "/api/settings/profile/avatar");
  assert.equal(shown.status, 200);
  assert.deepEqual(Buffer.from(shown.body), PICTURE);
});

test("a picture saved before the move, in JSKIT's own folder, is shown from there once and moves to the volume", async () => {
  const { request, onVolume, inJskit } = await withPicture();
  await fs.mkdir(path.dirname(inJskit), { recursive: true });
  await fs.rename(onVolume, inJskit);
  const shown = await request("GET", "/api/settings/profile/avatar");
  assert.equal(shown.status, 200);
  assert.deepEqual(Buffer.from(shown.body), PICTURE);
  assert.deepEqual(await fs.readFile(onVolume), PICTURE, "it moved to the volume");
  assert.equal(existsSync(inJskit), false, "and left the server's disk");
});

test("without its volume the server neither saves nor shows a picture, and writes nothing to its disk", async () => {
  const { request, inJskit } = await withPicture();
  await fs.rm(path.join(files, ".mercbot-files"));
  try {
    const refused = await request("POST", "/api/settings/profile/avatar", { upload: ["avatar", "me.png", "image/png", PICTURE] });
    assert.equal(refused.status, 503, JSON.stringify(refused.body));
    assert.equal((await request("GET", "/api/settings/profile/avatar")).status, 503);
    assert.equal(existsSync(inJskit), false);
  } finally {
    await fs.writeFile(path.join(files, ".mercbot-files"), "");
  }
});

test("removing a profile picture removes it from the volume", async () => {
  const { request, onVolume } = await withPicture();
  const removed = await request("DELETE", "/api/settings/profile/avatar");
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(existsSync(onVolume), false);
});
