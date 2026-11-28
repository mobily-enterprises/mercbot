import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { UPLOAD_LIMIT, tooBig, uploadStopped, writeUpload } from "../../packages/files/src/server/uploadedFile.js";

// What a person uploads (a chat's attachment, a file in the file browser, a file or picture on an app's record) is up to
// 150 MB, and one past it is refused saying so.
test("uploads take up to 150 MB, and one past it is refused naming the limit", () => {
  assert.equal(UPLOAD_LIMIT, 150 * 1024 * 1024);
  const refused = tooBig();
  assert.deepEqual([refused.status ?? refused.statusCode, refused.message, refused.params?.limitMb ?? refused.details?.params?.limitMb], [413, "That file is too big; the limit is 150 MB.", 150]);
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

// A request cut short ends its file stream with no error, so what arrived looks whole: the route asks the request.
test("an upload whose request was cut short is told apart from a whole one", () => {
  assert.equal(uploadStopped({ raw: { readableAborted: true } }), true);
  assert.equal(uploadStopped({ raw: { aborted: true } }), true);
  assert.equal(uploadStopped({ raw: { readableAborted: false, aborted: false } }), false);
});
