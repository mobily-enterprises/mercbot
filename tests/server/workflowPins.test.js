import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

// Mercbot's workflows run with write access to the repository (cla.yml writes the signatures), so every action they run
// is pinned to the commit its release tag named when it was chosen, with the tag beside it: a tag moved later (by its
// owner, or by whoever took the account) runs nothing new here, and a reader sees which release the commit is. A local
// action (./) is this repository's own.

const WORKFLOWS = fileURLToPath(new URL("../../.github/workflows/", import.meta.url));
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d[\w.-]*$/u;

test("every action a workflow uses is pinned to a commit, its tag named beside it", () => {
  const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/u.test(name));
  const used = files.flatMap((name) =>
    readFileSync(path.join(WORKFLOWS, name), "utf8")
      .split("\n")
      .flatMap((line, index) => {
        const found = /^\s*(?:-\s+)?uses:\s*(.+?)\s*$/u.exec(line);
        return found ? [{ at: `${name}:${index + 1}`, action: found[1] }] : [];
      })
  );
  assert.equal(used.length, 6, "the workflows' six actions were read");
  const unpinned = used.filter(({ action }) => !action.startsWith("./") && !PINNED.test(action));
  assert.deepEqual(unpinned, []);
});
