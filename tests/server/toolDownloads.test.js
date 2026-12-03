import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The downloads scripts/install-tools.sh and scripts/build-toolbox.sh make: each says it is downloading on standard
// error, and one that doesn't match its pinned sum is deleted and said so, with what to do. Their functions run here
// as the scripts define them, with a stand-in curl that writes down each address it is asked for; the scripts
// themselves aren't run (they install the real tools).
const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts");
const BODY = "the release's bytes\n";
const SUM = createHash("sha256").update(BODY).digest("hex");
const URL = "https://example.invalid/tool.tar.gz";

/** The script's functions named, as it defines them (from `name() {` to its closing `}`). */
function functionsOf(script, names) {
  const lines = readFileSync(path.join(SCRIPTS, script), "utf8").split("\n");
  return names.map((name) => {
    const start = lines.findIndex((line) => line.startsWith(`${name}() {`));
    assert.ok(start >= 0, `${script} defines ${name}`);
    if (lines[start].trimEnd().endsWith("}")) return lines[start];
    return lines.slice(start, lines.indexOf("}", start) + 1).join("\n");
  }).join("\n");
}

function computer(context) {
  const root = mkdtempSync(path.join(os.tmpdir(), "tool-downloads-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  const downloads = path.join(root, "downloads");
  for (const dir of [bin, downloads]) mkdirSync(dir);
  writeFileSync(path.join(bin, "curl"), `#!/bin/bash
for arg; do last="$arg"; done
echo "$last" >>"$CALLS"
while [ "$#" -gt 0 ]; do [ "$1" = -o ] && printf '%s' "$BODY" >"$2"; shift; done
`, { mode: 0o755 });
  const calls = path.join(root, "calls");
  /** Runs `script` in bash after the functions, answering its status, standard error and curl's calls. */
  const run = (functions, script) => new Promise((resolve) => {
    writeFileSync(calls, "");
    execFile("bash", ["-c", `set -euo pipefail\n${functions}\n${script}`], {
      env: { PATH: `${bin}:${process.env.PATH}`, CALLS: calls, BODY, DOWNLOADS: downloads }
    }, (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr, calls: readFileSync(calls, "utf8").split("\n").filter(Boolean) }));
  });
  return { downloads, run };
}

test("install-tools says each download as it starts, on standard error, and downloads a file once", async (context) => {
  const { downloads, run } = computer(context);
  const fetch = functionsOf("install-tools.sh", ["say", "fetch"]);
  const first = await run(fetch, `fetch ${URL} ${SUM} tool.tar.gz`);
  assert.deepEqual([first.status, first.stdout, first.stderr, first.calls], [0, "", "Downloading tool.tar.gz.\n", [URL]]);
  assert.equal(readFileSync(path.join(downloads, "tool.tar.gz"), "utf8"), BODY);
  const again = await run(fetch, `fetch ${URL} ${SUM} tool.tar.gz`);
  assert.deepEqual([again.status, again.stderr, again.calls], [0, "", []]);
});

test("install-tools deletes a download that doesn't match its pinned sum and says so, with what to do", async (context) => {
  const { downloads, run } = computer(context);
  const failed = await run(functionsOf("install-tools.sh", ["say", "fetch"]), `fetch ${URL} ${"0".repeat(64)} tool.tar.gz`);
  assert.equal(failed.status, 1);
  assert.equal(failed.stderr.split("\n").at(-2),
    `tool.tar.gz doesn't match the SHA-256 sum pinned in scripts/install-tools.sh, so it was deleted. Run scripts/install-tools.sh again to download it again; if it still doesn't match, ${URL} isn't the file that was pinned.`);
  assert.equal(existsSync(path.join(downloads, "tool.tar.gz")), false);
});

test("build-toolbox says each download as it starts, on standard error, and downloads a file once", async (context) => {
  const { downloads, run } = computer(context);
  const download = functionsOf("build-toolbox.sh", ["say", "checked", "download"]);
  const first = await run(download, `download "$DOWNLOADS/tool.tar.gz" ${SUM} ${URL}`);
  assert.deepEqual([first.status, first.stdout, first.stderr, first.calls], [0, "", "Downloading tool.tar.gz.\n", [URL]]);
  assert.equal(readFileSync(path.join(downloads, "tool.tar.gz"), "utf8"), BODY);
  const again = await run(download, `download "$DOWNLOADS/tool.tar.gz" ${SUM} ${URL}`);
  assert.deepEqual([again.status, again.stderr, again.calls], [0, "", []]);
});

test("build-toolbox deletes a download that doesn't match its pinned sum and says so, with what to do", async (context) => {
  const { downloads, run } = computer(context);
  const failed = await run(functionsOf("build-toolbox.sh", ["say", "checked", "download"]), `download "$DOWNLOADS/tool.tar.gz" ${"0".repeat(64)} ${URL}`);
  assert.equal(failed.status, 1);
  assert.equal(failed.stderr.split("\n").at(-2),
    `tool.tar.gz doesn't match the SHA-256 sum pinned in scripts/build-toolbox.sh, so it was deleted. Build the toolbox again to download it again; if it still doesn't match, ${URL} isn't the file that was pinned.`);
  assert.equal(existsSync(path.join(downloads, "tool.tar.gz")), false);
});
