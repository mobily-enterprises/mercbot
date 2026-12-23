import assert from "node:assert/strict";
import test from "node:test";
import { LIMITS, createPageFiles } from "../../packages/files/src/server/pageFiles.js";

// A standalone copy (GET …/pages/copy, anyone in the home) carries the files of its page's folder inside it. Those
// files may come from a bot's command or an upload at any size, so the copy reads only that folder, each file up to
// a page file's limit, and is refused, saying why, past what a page carries in all (pageFiles.js LIMITS).

const PAGE = "/files/bot/Pages/party.html";
const MB = 1024 * 1024;

/** A store holding `sizes` (bytes, by path), recording each read and the most it asked for. */
function storeOf(sizes) {
  const reads = [];
  const found = (filePath) => (filePath in sizes ? { path: filePath } : null);
  const store = {
    existingFiles: async (_place, paths) => paths.map((filePath) => ({ path: filePath, file: found(filePath) })),
    existingFile: async (_place, filePath) => found(filePath),
    readFound: async (_place, file, { most = Infinity } = {}) => {
      reads.push([file.path, most]);
      const size = sizes[file.path];
      return size > most ? { bytes: null, size } : { bytes: Buffer.alloc(size, 1), size };
    }
  };
  return { files: createPageFiles({ store }), reads };
}

test("a standalone copy leaves out a file of the page's folder larger than a page file may be, reading no more of it", async () => {
  const { files, reads } = storeOf({ "/files/bot/Pages/party.files/film.mp4": LIMITS.fileBytes + 1 });
  const answer = await files.asDataAddress({}, PAGE, "party.files/film.mp4");
  assert.ok(answer === null, `answered ${String(answer).slice(0, 40)}…`);
  assert.deepEqual(reads, [["/files/bot/Pages/party.files/film.mp4", LIMITS.fileBytes]]);
});

test("a standalone copy whose folder's files pass what a page carries in all is refused, saying why", async () => {
  const sizes = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`/files/bot/Pages/party.files/${index + 1}.png`, 9 * MB]));
  const { files } = storeOf(sizes);
  await assert.rejects(files.asDataAddresses({}, PAGE, ["1", "2", "3", "4", "5"].map((name) => `party.files/${name}.png`)), {
    statusCode: 413,
    code: "files_page_too_big",
    message: "This page's folder holds more than a copy can carry: at most 40 MB in all. Ask its bot for fewer or smaller files, then download it again."
  });
});

test("a standalone copy reads nothing outside the page's folder, even by a path that leaves it", async () => {
  const { files, reads } = storeOf({ "/files/bot/Pages/other.png": 10 });
  assert.equal(await files.asDataAddress({}, PAGE, "party.files/../other.png"), null);
  assert.deepEqual(reads, []);
});
