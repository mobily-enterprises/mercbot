import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { MODEL_CALLS, MODEL_INPUTS } from "../../packages/bots/src/server/modelInputs.js";

// R12 (D-112): every path that builds a model's input has a row in packages/bots/src/server/modelInputs.js, which
// names what it reads and its reach. The scan below counts the model calls in the server source; a call site with no
// row, or a row whose counts no longer match, fails here, so a new model call can't reach a prompt unlisted.
const ROOT = path.resolve(import.meta.dirname, "..", "..");
const SOURCE_ROOTS = ["packages", "server", "src/server"];
const REACHES = new Set(["reader", "public", "none"]);
// The table itself names the calls: it isn't a call site.
const TABLE = "packages/bots/src/server/modelInputs.js";

/** Every server-side source file under the roots, as a path from the repository's root. */
function sourceFiles() {
  const files = [];
  const walk = (folder) => {
    let entries;
    try {
      entries = readdirSync(path.join(ROOT, folder), { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const relative = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "client" || entry.name === "test" || entry.name === "tests") continue;
        walk(relative);
      } else if (/\.(?:js|mjs|cjs)$/u.test(entry.name) && relative.split(path.sep).join("/") !== TABLE) {
        files.push(relative.split(path.sep).join("/"));
      }
    }
  };
  for (const root of SOURCE_ROOTS) walk(root);
  return files;
}

/** The model calls one source makes, by call: code only, comments and imports left out. */
function callsIn(source) {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//gu, "")
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|import\s)/u.test(line))
    .join("\n");
  const counts = {};
  for (const call of MODEL_CALLS) {
    const pattern = call.includes("/") || call.startsWith(":")
      ? new RegExp(call.replace(/[/]/gu, "\\/"), "gu")
      : new RegExp(`\\b${call}\\s*\\(`, "gu");
    const found = code.match(pattern)?.length ?? 0;
    if (found) counts[call] = found;
  }
  return counts;
}

/** The model calls of every source file that makes one, by file. */
function scanned() {
  const byFile = new Map();
  for (const file of sourceFiles()) {
    const counts = callsIn(readFileSync(path.join(ROOT, file), "utf8"));
    if (Object.keys(counts).length) byFile.set(file, counts);
  }
  return byFile;
}

/** The scanned calls against the table: what's missing, extra or miscounted. */
function mismatches(byFile, inputs) {
  const rows = new Map(inputs.map((row) => [row.file, row]));
  const problems = [];
  for (const [file, counts] of byFile) {
    const row = rows.get(file);
    if (!row) problems.push(`${file} calls ${JSON.stringify(counts)} with no row in modelInputs.js: add one (what it reads, its reach).`);
    else if (JSON.stringify(sorted(row.calls)) !== JSON.stringify(sorted(counts))) {
      problems.push(`${file} calls ${JSON.stringify(sorted(counts))}, its row says ${JSON.stringify(sorted(row.calls))}: update the row.`);
    }
  }
  for (const file of rows.keys()) {
    if (!byFile.has(file)) problems.push(`modelInputs.js lists ${file}, which makes no model call: remove its row.`);
  }
  return problems;
}

const sorted = (counts) => Object.fromEntries(Object.entries(counts).sort(([first], [second]) => first.localeCompare(second)));

test("every model call site in the server source has its row in modelInputs.js, with its counts", () => {
  assert.deepEqual(mismatches(scanned(), MODEL_INPUTS), []);
});

test("every row says what its path reads, a reach the model's reader decides, and whether it sends the shared start", () => {
  for (const row of MODEL_INPUTS) {
    assert.ok(REACHES.has(row.reach), `${row.file}: reach "${row.reach}" is none of ${[...REACHES].join(", ")}`);
    assert.ok(row.path.trim() && row.reads.trim(), `${row.file} names its path and what it reads`);
    assert.ok(row.start === "shared" || /^[a-z]+(?:-[a-z]+)*$/u.test(row.start?.own ?? "") || row.start?.none?.trim(),
      `${row.file}: start is "shared", { own: "key name" } or { none: "why" }, not ${JSON.stringify(row.start)}`);
  }
  assert.equal(new Set(MODEL_INPUTS.map((row) => row.file)).size, MODEL_INPUTS.length, "one row per file");
});

// The paths that send the shared start (D-274), each proved by rendering its real requests against the warm-up's: a new
// "shared" row needs its proof here first.
const SHARED_PROOFS = Object.freeze({
  "packages/bots/src/server/botAgent.js": "tests/server/sharedStartAcrossHomes.integration.test.js",
  "packages/bots/src/server/warmUp.js": "tests/server/warmUp.test.js"
});

// The paths whose calls carry a fixed start's key of their own, each proved by its own test.
const OWN_START_PROOFS = Object.freeze({
  "packages/computer/src/server/stagehandModel.js": "tests/server/stagehandModel.test.js",
  "packages/bots/src/server/scriptWriter.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/chatTurns.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/templateDrafts.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/joiningIn.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/handOverNotes.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/botWriting.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/appAiWork.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/approvals.js": "tests/server/fixedStarts.test.js",
  "packages/bots/src/server/roomsMemory.js": "tests/server/roomsMemoryRefresh.integration.test.js",
  "packages/bots/src/server/botHistory.js": "tests/server/compaction.test.js"
});

test("every path with a fixed start of its own sends it under its key, and has a test that says so", () => {
  const own = MODEL_INPUTS.filter((row) => row.start?.own);
  assert.deepEqual(own.map((row) => row.file).sort(), Object.keys(OWN_START_PROOFS).sort());
  for (const row of own) {
    assert.match(readFileSync(path.join(ROOT, row.file), "utf8"), new RegExp(`sendingFixedStart\\("${row.start.own}"`, "u"), row.file);
    assert.match(readFileSync(path.join(ROOT, OWN_START_PROOFS[row.file]), "utf8"), new RegExp(`mercbot-${row.start.own}-`, "u"), OWN_START_PROOFS[row.file]);
  }
});

test("every path that sends the shared start has a test that renders its requests against the warm-up's", () => {
  const shared = MODEL_INPUTS.filter((row) => row.start === "shared").map((row) => row.file);
  assert.deepEqual(shared.sort(), Object.keys(SHARED_PROOFS).sort());
  // The comparison itself: where the warm-up's rendered request and the real one first differ (deepseekTemplate.mjs).
  for (const proof of Object.values(SHARED_PROOFS)) assert.match(readFileSync(path.join(ROOT, proof), "utf8"), /firstDifference\(/u, proof);
});

test("a new model call, or one in a file with no row, fails the guard by name", () => {
  const byFile = scanned();
  const [file, counts] = [...byFile].find(([name]) => name.endsWith("approvals.js"));
  const oneMore = new Map(byFile).set(file, { ...counts, generateOnce: counts.generateOnce + 1 });
  assert.match(mismatches(oneMore, MODEL_INPUTS).join("\n"), /approvals\.js calls .*generateOnce.*update the row/u);
  const unlisted = new Map(byFile).set("packages/bots/src/server/newPath.js", callsIn("await runLoop({ model });"));
  assert.match(mismatches(unlisted, MODEL_INPUTS).join("\n"), /newPath\.js calls \{"runLoop":1\} with no row/u);
  assert.deepEqual(callsIn("// generateOnce(\n/* runLoop( */\nimport { generateOnce } from \"x\";"), {}, "comments and imports aren't calls");
});
