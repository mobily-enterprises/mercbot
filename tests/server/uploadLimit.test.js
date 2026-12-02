import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readdir, readlink, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { UPLOAD_LIMIT, tooBig, uploadStopped, writeUpload } from "../../packages/files/src/server/uploadedFile.js";

// What a person uploads (a chat's attachment, a file in the file browser, a file or picture on an app's record) is up to
// 150 MB, and one past it is refused saying so.
test("uploads take up to 150 MB, and one past it is refused naming the limit", () => {
  assert.equal(UPLOAD_LIMIT, 150 * 1024 * 1024);
  const refused = tooBig();
  assert.deepEqual([refused.statusCode, refused.code, refused.message, refused.params], [413, "files_upload_too_big", "That file is too big; the limit is 150 MB.", { limitMb: 150 }]);
});

// An upload that stops partway (its connection lost, or Cancel pressed) leaves nothing behind (the person, 28 Nov: a
// cancelled upload stayed in the folder, cut short).
test("an upload that stops partway leaves no file", async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-upload-stopped-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const stopped = Readable.from((async function* parts() {
    yield Buffer.from("the first part of the book");
    throw new Error("Unexpected end of form");
  })());
  await assert.rejects(writeUpload(stopped, { target: path.join(dir, "book.txt"), media: { on: false }, item: {} }), /Unexpected end of form/u);
  assert.deepEqual(await readdir(dir), []);
});

// An upload is written only where nothing is: a link a bot's command made at its name after the name was chosen is
// never followed, nor removed, and the upload is refused as taken.
test("an upload never writes through, or over, what's at its name", async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-upload-taken-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "mb-upload-outside-"));
  context.after(() => Promise.all([rm(dir, { recursive: true, force: true }), rm(outside, { recursive: true, force: true })]));
  await symlink(path.join(outside, "planted.txt"), path.join(dir, "book.txt"));
  const refused = await writeUpload(Readable.from([Buffer.from("the book")]), { target: path.join(dir, "book.txt"), media: { on: false }, item: {} })
    .then(() => null, (error) => error);
  assert.deepEqual([refused?.statusCode, refused?.code], [409, "files_destination_taken"]);
  assert.deepEqual(await readdir(outside), [], "nothing was written where the link leads");
  assert.equal(await readlink(path.join(dir, "book.txt")), path.join(outside, "planted.txt"), "what was there stays");
});

// A request cut short ends its file stream with no error, so what arrived looks whole: the route asks the request.
test("an upload whose request was cut short is told apart from a whole one", () => {
  assert.equal(uploadStopped({ raw: { readableAborted: true } }), true);
  assert.equal(uploadStopped({ raw: { aborted: true } }), true);
  assert.equal(uploadStopped({ raw: { readableAborted: false, aborted: false } }), false);
});
