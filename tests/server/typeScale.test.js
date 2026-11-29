import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// docs/ui-style.md, section 2: a screen sizes its text on Mercbot's type scale (`.mb-text-11` to `-22` in
// src/styles/mercbot.css, or its own CSS), in the one system font the theme gives Material 3's two typefaces. It writes
// no Material type class (`text-body-small`, `text-title-large`, ...), whose sizes and weights are Material's and not
// the scale's, and none of Vuetify 2's (`text-h6`, `text-subtitle-1`, `text-body-2`, `text-caption`, ...), which
// Vuetify 4 doesn't define, so they do nothing. The check reads every .vue file's template as written.

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MATERIAL = /\btext-(?:display|headline|title|body|label)-(?:large|medium|small)\b/gu;
const VUETIFY_2 = /\btext-(?:h[1-6]|subtitle-[12]|body-[12]|caption|overline)\b/gu;

/** Every .vue file under src/ and packages/, as a path from the app's root. */
function vueFiles(dir = "") {
  return readdirSync(path.join(APP, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : vueFiles(file);
    return entry.name.endsWith(".vue") ? [file] : [];
  });
}

/** Each `file:line class` a template writes from `pattern`. */
function written(pattern) {
  return [...vueFiles("src"), ...vueFiles("packages")].flatMap((file) => {
    const source = readFileSync(path.join(APP, file), "utf8");
    const start = source.indexOf("<template");
    const end = source.lastIndexOf("</template>");
    if (start < 0) return [];
    const before = source.slice(0, start).split("\n").length;
    return source.slice(start, end).split("\n").flatMap((line, index) =>
      [...line.matchAll(pattern)].map((match) => `${file}:${before + index} ${match[0]}`));
  });
}

test("no screen writes a Material type class: its text is on Mercbot's type scale", () => {
  assert.deepEqual(written(MATERIAL), []);
});

test("no screen writes one of Vuetify 2's type classes, which Vuetify 4 doesn't define", () => {
  assert.deepEqual(written(VUETIFY_2), []);
});
