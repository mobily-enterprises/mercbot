import assert from "node:assert/strict";
import test from "node:test";
import { renamedScript, usesScript } from "../../packages/apps/src/shared/scriptReferences.js";

// Where an app's draft names a script (script_list's unused, script_rename's moves): a query's or a button's `script`,
// and, for a function, its calls in formulas; a word that only contains the key, or a property of something, is no call.
const DRAFT = {
  screens: {
    main: {
      data: { rows: { script: "listed" } },
      content: [
        { type: "text", value: "=percent(40) + other.percent(1) + percentage(2)" },
        { type: "button", label: "Go", do: [{ runScript: { script: "set_device", input: {} } }] }
      ]
    }
  }
};

test("a draft uses the scripts its queries and buttons name, and the functions its formulas call", () => {
  const uses = (key, calls = false) => usesScript(DRAFT, key, calls);
  assert.deepEqual([uses("listed"), uses("set_device"), uses("percent", true), uses("toggle_device"), uses("pct", true), uses("percent")], [true, true, true, false, false, false]);
});

test("a rename moves exactly the references a draft uses", () => {
  const moved = renamedScript(DRAFT, "percent", "pct", true);
  assert.deepEqual(moved.screens.main.content[0].value, "=pct(40) + other.percent(1) + percentage(2)");
  assert.deepEqual([usesScript(moved, "pct", true), usesScript(moved, "percent", true)], [true, false]);
});
