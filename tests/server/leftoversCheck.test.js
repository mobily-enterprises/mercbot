import assert from "node:assert/strict";
import test from "node:test";
import { CLAIM_CHECKS, LEFTOVERS_MOST, leftFiles } from "../../packages/bots/src/server/replyChecks.js";

// A bot cleans up after itself (D-184): a reply that leaves more than a few files in the person's folders is sent back
// once, to keep only the results and put the in-between files in /work, unless they are what the person asked for. A
// contact clean-up left 13 working files as cards under one reply.
const run = (saved) => ({
  tools: {},
  attempted: [],
  after: [],
  picturesOn: false,
  showsCard: () => false,
  madePicture: () => false,
  savedFiles: () => saved
});
const checks = (saved) => CLAIM_CHECKS.map((check) => check(run(saved), "All done.", "Sort out my contact files")).filter(Boolean);
const files = (count) => Array.from({ length: count }, (_value, index) => `/files/chat/vcf-work/part-${index + 1}.csv`);

test("a reply leaving a few results isn't sent back", () => {
  assert.equal(LEFTOVERS_MOST, 3);
  assert.deepEqual(checks(files(3)), []);
  assert.deepEqual(checks([]), []);
});

test("a reply leaving more is sent back once, naming the files and where in-between ones go", () => {
  const [check, ...more] = checks(files(13));
  assert.deepEqual(more, [], "one check");
  assert.match(check, /^\(Check from Mercbot: your reply leaves 13 files in the person's folders: \/files\/chat\/vcf-work\/part-1\.csv, /u);
  assert.match(check, /part-10\.csv and 3 more\./u, "at most ten named");
  assert.match(check, /If they are the results the person asked for, keep them and say what each is\./u);
  assert.match(check, /move the in-between ones to \/work, which is emptied when your job is done, or delete them/u);
});

test("only the person's folders count: a page's or the working folder's paths never do", () => {
  assert.deepEqual(leftFiles(["/work/a", "/work/b", "/work/c", "/work/d", "/files/chat/result.csv"]), []);
  assert.deepEqual(leftFiles(files(4)), files(4));
});
