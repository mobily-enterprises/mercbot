import assert from "node:assert/strict";
import test from "node:test";
import { copyToDrop, databaseMadeAlready, hostMark, testCopyName } from "../support/testDatabase.mjs";

// The test server's database copies (tests/support/testDatabase.mjs): machines whose runs share one test server, and
// so one TEST_DB_NAME, each make copies named for their own host, and a run drops only its own machine's copies: its
// own, and those of its machine's runs whose process has gone. Another machine's processes can't be seen from here.
const ENV = Object.freeze({ TEST_DB_NAME: "mercbot_test" });
const HERE = hostMark("ci-runner-1");
const THERE = hostMark("ci-runner-2");
const nobodyRuns = () => false;
const everyoneRuns = () => true;

test("a copy's name says the machine that made it, the run and its part, within PostgreSQL's 63 bytes", () => {
  assert.match(HERE, /^[0-9a-f]{6}$/u);
  assert.notEqual(HERE, THERE);
  assert.equal(testCopyName(4242, "fx", ENV, HERE), `mercbot_test_${HERE}r4242_fx`);
  const long = { TEST_DB_NAME: "a_test_database_named_by_someone_who_likes_long_names_very_much" };
  assert.ok(Buffer.byteLength(testCopyName(4194304, "templates", long, HERE)) <= 63, "the longest a run's pid and part are");
});

test("a run drops its own copies, and its machine's copies whose run has gone", () => {
  const options = { environment: ENV, host: HERE };
  assert.equal(copyToDrop(testCopyName(4242, "e1", ENV, HERE), 4242, { ...options, running: everyoneRuns }), true, "its own");
  assert.equal(copyToDrop(testCopyName(17, "e1", ENV, HERE), 4242, { ...options, running: nobodyRuns }), true, "a run of this machine that has gone");
  assert.equal(copyToDrop(testCopyName(17, "e1", ENV, HERE), 4242, { ...options, running: everyoneRuns }), false, "a run of this machine still going");
});

test("a run never drops another machine's copies, even where no process of its pid runs here", () => {
  const options = { environment: ENV, host: HERE, running: nobodyRuns };
  assert.equal(copyToDrop(testCopyName(17, "e1", ENV, THERE), 4242, options), false);
  assert.equal(copyToDrop(testCopyName(4242, "e1", ENV, THERE), 4242, options), false, "even one of its own pid");
  assert.equal(copyToDrop("mercbot_test_tpl", 4242, options), false, "nor the template");
  assert.equal(copyToDrop("mercbot_test_r17_e1", 4242, options), false, "nor a copy named without its machine");
});

test("the test database made by another run at the same moment counts as made", () => {
  assert.equal(databaseMadeAlready({ code: "42P04" }), true, "it was there by the time this run asked");
  assert.equal(databaseMadeAlready({ code: "23505" }), true, "the other run's CREATE DATABASE committed first");
  assert.equal(databaseMadeAlready({ code: "42501" }), false, "a refusal still stops the run");
});
