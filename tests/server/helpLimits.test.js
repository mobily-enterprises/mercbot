import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PRACTICE_RECORDS } from "../../packages/apps/src/server/anyapi.js";
import { LIMITS as SCRIPT_LIMITS } from "../../packages/apps/src/server/scriptChecks.js";
import { COMPUTER_LIMITS } from "../../packages/apps/src/server/scriptComputer.js";
import { PER_HOUR, SHOWN } from "../../packages/apps/src/server/watches.js";
import { LIMITS as APP_LIMITS } from "../../packages/apps/src/shared/check.js";
import { MOST_PINS } from "../../packages/apps/src/shared/index.js";
import { KNOWLEDGE_LIMITS } from "../../packages/bots/src/server/botKnowledge.js";
import { MIN_INTERVAL_MINUTES } from "../../packages/bots/src/server/routineSchedule.js";
import { FAILURES_BEFORE_PAUSE } from "../../packages/bots/src/shared/routineState.js";
import { MAX_RECORDING_MS } from "../../packages/computer/src/server/recorder.js";

// The help's tables of limits say the numbers Mercbot keeps to, read here from the modules that keep them: an app's size
// (help/apps-builder.md, check.js and the sidebar's pins), a script's run (help/apps-logic.md, scriptChecks.js and
// scriptComputer.js), a bot's knowledge (help/bots.md, botKnowledge.js), and routines, watches and teaching
// (help/skills-and-routines.md). A limit changed in its module makes its help wrong here, not on a reader's screen.

/** Each row of a help page's tables, by its first cell: its other cells. */
function rowsOf(page) {
  const text = readFileSync(new URL(`../../help/${page}.md`, import.meta.url), "utf8");
  const rows = text.split("\n").filter((line) => line.startsWith("|") && !/^\|\s*-/u.test(line));
  return new Map(rows.map((line) => line.slice(1, -1).split("|").map((cell) => cell.trim())).map(([label, ...cells]) => [label, cells]));
}
/** A whole number as the help writes it: 1,000. */
const number = (value) => value.toLocaleString("en-GB");
/** Milliseconds as the help's tables say them: Half a second, 1 second, 30 seconds. */
const seconds = (ms) => (ms === 500 ? "Half a second" : `${ms / 1000} second${ms === 1000 ? "" : "s"}`);
/** A count of calls, None for none. */
const calls = (count) => (count ? String(count) : "None");

test("the Builder's limits are an app's own", () => {
  const rows = rowsOf("apps-builder");
  assert.deepEqual(
    ["Screens per app", "Parts per screen", "Queries per screen", "Records per page in a list (with pages after it)", "Pinned apps per home", "Records copied per table"].map((label) => rows.get(label)),
    [[String(APP_LIMITS.screens)], [String(APP_LIMITS.nodes)], [String(APP_LIMITS.queries)], [String(APP_LIMITS.rows)], [String(MOST_PINS)], [`The newest ${number(PRACTICE_RECORDS)}`]]
  );
});

test("a script's limits in one run are each kind of run's own", () => {
  const rows = rowsOf("apps-logic");
  const { run, job, rule } = SCRIPT_LIMITS;
  const megabytes = (bytes) => `${bytes / 1024 / 1024} MB`;
  assert.deepEqual(
    ["Its own working time", "Memory", "Longest run, including waiting", "Record calls", "Web calls", "Connected-app calls", "Programs on the computer"].map((label) => rows.get(label)),
    [
      [seconds(run.cpuMs), seconds(job.cpuMs), seconds(rule.cpuMs)],
      [megabytes(run.memory), megabytes(job.memory), megabytes(rule.memory)],
      [seconds(run.wallMs), seconds(job.wallMs), seconds(rule.wallMs)],
      [`${run.data} reads and writes`, `${job.data} reads and writes`, `${rule.data} reads (rules only read)`],
      [calls(run.web), calls(job.web), calls(rule.web)],
      [calls(run.connected), calls(job.connected), calls(rule.connected)],
      [
        `${COMPUTER_LIMITS.perRun.action} a button, of up to ${COMPUTER_LIMITS.seconds.action} seconds each (none for screens' data)`,
        `${COMPUTER_LIMITS.perRun.job}, of up to ${COMPUTER_LIMITS.seconds.job / 60} minutes each`,
        "None"
      ]
    ]
  );
});

test("Knowledge's limits are a bot's knowledge's own", () => {
  const rows = rowsOf("bots");
  assert.deepEqual(
    ["Always in mind, in all", "One piece of text or one file", "Everything one bot knows"].map((label) => rows.get(label)),
    [
      [`${number(KNOWLEDGE_LIMITS.inMind)} characters, about 20 pages`],
      [`${number(KNOWLEDGE_LIMITS.piece)} characters, about 1,000 pages`],
      [`${number(KNOWLEDGE_LIMITS.bot)} characters, in up to ${KNOWLEDGE_LIMITS.pieces} pieces`]
    ]
  );
});

test("routines', watches' and teaching's limits are their own", () => {
  const rows = rowsOf("skills-and-routines");
  assert.deepEqual(
    ["How often a routine runs", "A routine that keeps failing", "A watch", "One watch run", "A teaching recording"].map((label) => rows.get(label)),
    [
      [`At most once every ${MIN_INTERVAL_MINUTES} minutes`],
      [`Pauses itself after ${FAILURES_BEFORE_PAUSE} failed runs in a row`],
      [`Pauses itself after firing more than ${PER_HOUR} times in an hour, counting its runs and the ones still waiting`],
      [`Shows up to ${SHOWN} records; the rest are counted`],
      [`${MAX_RECORDING_MS / 60_000} minutes`]
    ]
  );
});
