import assert from "node:assert/strict";
import test from "node:test";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";
import { appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// What a bot is told when OneDrive can't do what it asked (microsoftApps.js): a folder or a file that isn't text read as
// text, a file OneDrive didn't take, and a Word file's contents replaced with text, each in words, with nothing sent
// that would read or change the file.

/** Graph's and OneDrive's stand-in: `routes` by "METHOD path", the rest refused; keeps each request's "METHOD path". */
const asked = ({ method, url }) => `${method} ${new URL(url).pathname}`;
const fakeOneDrive = (context, routes) => routeFetch(context, routes, {
  match: (pattern, request) => pattern === asked(request),
  record: asked,
  headers: { "content-type": "application/json" }
});

const ITEMS = {
  "GET /v1.0/me/drive/items/F1": [200, { id: "F1", name: "Projects", folder: { childCount: 2 } }],
  "GET /v1.0/me/drive/items/W1": [200, { id: "W1", name: "Report.docx", file: { mimeType: "application/msword" } }]
};
const toldTheBot = (message) => (error) => {
  assert.ok(error instanceof ConnectedAppError, "the bot is told, in words");
  assert.equal(error.message, message);
  return true;
};
const UPLOAD_SESSION = {
  "POST /v1.0/me/drive/root:/Mercbot/notes.txt:/createUploadSession": [200, { uploadUrl: "https://upload.onedrive.example/session-1" }]
};
const NOTES = { name: "notes.txt", data: Buffer.from("hello") };

test("a OneDrive upload refused with words of its own says them", async (context) => {
  fakeOneDrive(context, { ...UPLOAD_SESSION, "PUT /session-1": [413, { error: { code: "maxFileSizeExceeded", message: "The file is too large." } }] });
  await assert.rejects(microsoft.saveFile(appKey("k"), NOTES), toldTheBot("The file is too large."));
});

test("a OneDrive upload refused without words says OneDrive didn't take the file", async (context) => {
  fakeOneDrive(context, { ...UPLOAD_SESSION, "PUT /session-1": [413, {}] });
  await assert.rejects(microsoft.saveFile(appKey("k"), NOTES), toldTheBot("OneDrive didn't take the file just now. Try again in a few minutes."));
});

test("a OneDrive folder read as text is refused as a folder, its contents never asked", async (context) => {
  const calls = fakeOneDrive(context, ITEMS);
  await assert.rejects(microsoft.readFileText(appKey("k"), "F1"), toldTheBot("Projects is a folder."));
  assert.deepEqual(calls, ["GET /v1.0/me/drive/items/F1"]);
});

test("a OneDrive file that isn't text, read as text, is refused with the way to read it", async (context) => {
  const calls = fakeOneDrive(context, ITEMS);
  await assert.rejects(
    microsoft.readFileText(appKey("k"), "W1"),
    toldTheBot("Report.docx isn't a text file; download it and read your copy with read_file.")
  );
  assert.deepEqual(calls, ["GET /v1.0/me/drive/items/W1"]);
});

test("a OneDrive folder downloaded is refused as a folder", async (context) => {
  const calls = fakeOneDrive(context, ITEMS);
  await assert.rejects(microsoft.downloadFile(appKey("k"), "F1"), toldTheBot("Projects is a folder."));
  assert.deepEqual(calls, ["GET /v1.0/me/drive/items/F1"]);
});

test("a Word file's contents in OneDrive are never replaced with text", async (context) => {
  const calls = fakeOneDrive(context, { ...ITEMS, "PUT /v1.0/me/drive/items/W1/content": [200, { id: "W1", name: "Report.docx" }] });
  await assert.rejects(
    microsoft.updateFile(appKey("k"), "W1", { text: "New words" }),
    toldTheBot("Only text files can have their contents replaced with text; a Word or Excel file needs its own app.")
  );
  assert.deepEqual(calls, ["GET /v1.0/me/drive/items/W1"]);
});
