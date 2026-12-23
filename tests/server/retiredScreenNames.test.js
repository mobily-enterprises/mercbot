import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findRetired } from "../support/retiredNames.mjs";

// The names Mercbot retired (help/WRITING.md lists the words in use), kept off the screens as helpPages.test.js keeps
// them out of the help: a screen or a server message using one sends a person looking for something that isn't
// there, and a bot's template, skill or tool description using one has the bot repeat it to people. The scanner
// (tests/support/retiredNames.mjs) reads only the text a person or a bot reads, a wrapped sentence whole.

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const WRITING = "the words are listed in help/WRITING.md";

// Text that must keep a retired word, each with its reason. Keep this list short: a word a bot reads it repeats to
// people, so bot-facing text uses the new names too.
const ALLOWED = [
  // [file relative to public/, the retired word (null: any), why it stays, the pieces it stays in]
  // What's new's dated lines record what each name was when that release came out, the renames included.
  ["packages/bots/skills/whats-new.md", null, "a dated line of the release history", /^- \d{4}-\d{2}-\d{2}: /u],
  // An app's records piece shows as a "gallery" (pictures first): the value the Builder writes, not the template gallery.
  ["packages/bots/skills/building-apps.md", "gallery", "a records piece's kind"]
];

/** Every file under a folder whose name passes `keep`; none when the folder isn't there. */
function filesUnder(folder, keep) {
  try {
    return readdirSync(folder, { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && keep(entry.name))
      .map((entry) => path.join(entry.parentPath, entry.name));
  } catch {
    return [];
  }
}

function readableFiles() {
  const packages = readdirSync(path.join(ROOT, "packages"));
  const plugins = readdirSync(path.join(ROOT, "plugins"));
  return [
    ...filesUnder(path.join(ROOT, "src"), (name) => /\.(?:vue|js)$/u.test(name)),
    ...packages.flatMap((name) => filesUnder(path.join(ROOT, "packages", name, "src/server"), (file) => file.endsWith(".js"))),
    // What the bots read: their templates, Mercbot's skills, and each plugin's tools and skill.
    ...filesUnder(path.join(ROOT, "bot-templates"), (name) => name.endsWith(".json")),
    ...packages.flatMap((name) => filesUnder(path.join(ROOT, "packages", name, "skills"), (file) => file.endsWith(".md"))),
    ...plugins.flatMap((name) => filesUnder(path.join(ROOT, "plugins", name), (file) => file === "plugin.json" || file === "skill.md")),
    // Colleague's guides: Colleague reads these and repeats them to people.
    ...filesUnder(path.join(ROOT, "docs/colleague-usage"), (name) => name.endsWith(".md"))
  ].map((file) => ({ file: path.relative(ROOT, file), source: readFileSync(file, "utf8") }));
}

test("no screen, server message or bot-facing text uses a name Mercbot retired", () => {
  assert.deepEqual(findRetired(readableFiles(), ALLOWED).map((finding) => `${finding}; ${WRITING}`), []);
});

test("a .vue text node wrapped across lines is read whole", () => {
  const source = "<template>\n  <p>\n    Open Connect\n    apps to add one.\n  </p>\n</template>\n";
  assert.deepEqual(findRetired([{ file: "src/A.vue", source }]), ['src/A.vue:3 "Connect apps": use Connect accounts']);
});

test("string literals joined by + are read as one", () => {
  const source = 'const message = "Open Connect " +\n  "apps to add one.";\n';
  assert.deepEqual(findRetired([{ file: "packages/x/src/server/a.js", source }]), ['packages/x/src/server/a.js:1 "Connect apps": use Connect accounts']);
});

test("a bot template's string is read with its line breaks as spaces", () => {
  const source = '{\n  "instructions": "Open Connect\\n apps first."\n}\n';
  assert.deepEqual(findRetired([{ file: "bot-templates/a.json", source }]), ['bot-templates/a.json:2 "Connect apps": use Connect accounts']);
});

test("separate strings stay separate pieces, and an allowed piece is kept", () => {
  const source = 'const words = ["Connect", "apps"];\nconst kept = "Connect apps";\n';
  const allowed = [["a.js", null, "a fixture", /^Connect apps$/u]];
  assert.deepEqual(findRetired([{ file: "a.js", source }], allowed), []);
});

test("a block comment never closed is left out to the end of the file", () => {
  const source = 'const x = "Connect apps"; /* Connect apps never closed';
  assert.deepEqual(findRetired([{ file: "a.js", source }]), ['a.js:1 "Connect apps": use Connect accounts']);
});
