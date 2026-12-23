import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

// Each update test's `*TemplateBefore.json` (tests/support/templateTests.mjs templateBefore) is the version of its
// template that shipped, byte for byte: here is the commit it shipped in, the template it is, and the Git blob id of
// its bytes, so a fixture changed by one byte fails, and anyone can check it against the commit with
// `git show <commit>:packages/apps/templates/<key>.json`, which the second test does where the history is there.
const SUPPORT = path.join(import.meta.dirname, "..", "support");
const SHIPPED = Object.freeze({
  "trainingTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "training", "8462eddf7410fe591272997ecf6ebc06d08a56db"],
  "eventSignupsTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "event_signups", "92f46d777aa05b7503d8ad4e1db49d6dae945806"],
  "expensesTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "expenses", "53133ebac18740ee96d92a83e33e494edeae4f33"],
  "tripsTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "trips", "d69666add442f75d349bd5fbf95bde4dbf268bb2"],
  "projectsTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "projects", "dba743c2c50297e35f1943213a4522e537e78fba"],
  "roomBookingsTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "room_bookings", "b79fe5ad1d06c1adb26d90e4fc6aefd7f11659e6"],
  "okrsTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "okrs", "f1f55bcbfd7bd9054fedf1d645ed9e9142c33ff1"],
  "petCareTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "pet_care", "8fc3eb9d2b9aaa3699631858958642c19d79c5b1"],
  "contactsTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "contacts", "cc4db373a5636564b38b2e6add786f602187ae4d"],
  "onboardingTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "onboarding", "237d1b36b31c6413aeb07cbecb6f98c13f8ab5b5"],
  "staffTemplateBefore.json": ["973284d4741418c6c2c88adb908716d31acc4f46", "staff", "0ff461af2c1eda3e2173272543090538cc13efdd"],
  "contractsNoticeTemplateBefore.json": ["448e95924eeac5f26b8ec3da744db44ada1e10dc", "contracts", "42ad89d0697d32464d78584e50a3298ffae67714"]
});

/** Git's blob id of `bytes`, as `git hash-object` gives it. */
const blobId = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

test("each template fixture is the shipped template's bytes, its blob id unchanged", () => {
  const changed = Object.entries(SHIPPED).filter(([file, [, , blob]]) => blobId(readFileSync(path.join(SUPPORT, file))) !== blob).map(([file]) => file);
  assert.deepEqual(changed, []);
});

/** The commits named above, where this checkout has them: not in a copy of the files without their history. */
function historyHere() {
  try {
    for (const commit of new Set(Object.values(SHIPPED).map(([at]) => at))) execFileSync("git", ["cat-file", "-e", `${commit}^{commit}`], { cwd: SUPPORT, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("each template fixture's blob is its template's at the commit it shipped in", {
  skip: historyHere() ? false : "this checkout has no Git history of the shipped commits; the blob ids above still hold every fixture to its bytes"
}, () => {
  const differ = Object.entries(SHIPPED).filter(([, [commit, key, blob]]) => {
    const shipped = execFileSync("git", ["rev-parse", `${commit}:packages/apps/templates/${key}.json`], { cwd: SUPPORT, encoding: "utf8" }).trim();
    return shipped !== blob;
  }).map(([file]) => file);
  assert.deepEqual(differ, []);
});
