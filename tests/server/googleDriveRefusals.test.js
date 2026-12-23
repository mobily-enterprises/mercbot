import assert from "node:assert/strict";
import test from "node:test";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import * as google from "../../packages/bots/src/server/googleApps.js";
import { appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// What a bot is told when Google Drive can't do what it asked (googleDrive.js): a file that isn't text read as text, a
// folder downloaded, a file that isn't Google's own exported, and contents replaced where text can't go, each in words,
// with nothing downloaded or uploaded.

/** Drive's stand-in: each file by its id, answering a read of its fields; keeps "METHOD path" of each request. */
function fakeDrive(context, files) {
  const asked = ({ method, url }) => `${method} ${new URL(url).pathname}`;
  const routes = Object.fromEntries(Object.entries(files).map(([id, file]) => [`GET /drive/v3/files/${id}`, [200, file]]));
  return routeFetch(context, routes, { match: (pattern, request) => pattern === asked(request), record: asked, headers: { "content-type": "application/json" } });
}

const FILES = {
  p1: { id: "p1", name: "photo.png", mimeType: "image/png" },
  z1: { id: "z1", name: "archive.zip", mimeType: "application/zip" },
  f1: { id: "f1", name: "Projects", mimeType: "application/vnd.google-apps.folder" },
  s1: { id: "s1", name: "Budget", mimeType: "application/vnd.google-apps.spreadsheet" },
  k1: { id: "k1", name: "Pitch", mimeType: "application/vnd.google-apps.presentation" }
};
const toldTheBot = (message) => (error) => {
  assert.ok(error instanceof ConnectedAppError, "the bot is told, in words");
  assert.equal(error.message, message);
  return true;
};
const fieldsRead = (...ids) => ids.map((id) => `GET /drive/v3/files/${id}`);

test("a Drive file that isn't text, read as text, is refused naming its kind and the way to read it", async (context) => {
  const calls = fakeDrive(context, FILES);
  await assert.rejects(google.readFileText(appKey("k"), "p1"), toldTheBot("photo.png isn't text (a picture); download it and read your copy with read_file."));
  await assert.rejects(google.readFileText(appKey("k"), "z1"), toldTheBot("archive.zip isn't text (application/zip); download it and read your copy with read_file."));
  assert.deepEqual(calls, fieldsRead("p1", "z1"));
});

test("a Drive folder downloaded is refused as a folder", async (context) => {
  const calls = fakeDrive(context, FILES);
  await assert.rejects(google.downloadFile(appKey("k"), "f1"), toldTheBot("Projects is a folder."));
  assert.deepEqual(calls, fieldsRead("f1"));
});

test("a Drive file that isn't Google's own is never exported to another format", async (context) => {
  const calls = fakeDrive(context, FILES);
  await assert.rejects(google.downloadFile(appKey("k"), "p1", "pdf"), toldTheBot("Only Google's own documents can be exported; photo.png downloads as it is."));
  assert.deepEqual(calls, fieldsRead("p1"));
});

test("a Drive file that isn't text never has its contents replaced with text", async (context) => {
  const calls = fakeDrive(context, FILES);
  await assert.rejects(
    google.updateFile(appKey("k"), "p1", { text: "New words" }),
    toldTheBot("Only text files and Google Docs can have their contents replaced with text.")
  );
  assert.deepEqual(calls, fieldsRead("p1"));
});

test("a Google Sheet or Slides never has its contents replaced with text", async (context) => {
  const calls = fakeDrive(context, FILES);
  const said = "A Google Sheet or Slides can't have its contents replaced with text; use their own app.";
  await assert.rejects(google.updateFile(appKey("k"), "s1", { text: "a,b" }), toldTheBot(said));
  await assert.rejects(google.updateFile(appKey("k"), "k1", { text: "Slide one" }), toldTheBot(said));
  assert.deepEqual(calls, fieldsRead("s1", "k1"));
});

test("a Drive download Google first refuses is never kept as the file, even when asking again is answered", async () => {
  const answers = [
    () => Response.json({ id: "t1", name: "notes.txt", mimeType: "text/plain" }),
    () => new Response("conflict", { status: 409 }),
    () => Response.json({})
  ];
  const key = { token: "t", fetch: async () => answers.shift()() };
  await assert.rejects(google.downloadFile(key, "t1"), toldTheBot("Google answered 409."));
  assert.equal(answers.length, 0, "the refusal was asked again once, to say it in words");
});
