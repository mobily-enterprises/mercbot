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

// Section 2's weights: 400 and 600, and 700 only for a heading inside a bot's reply (`.mb-rich h1..h4`). Read from the
// shared stylesheet and the screens of the template gallery, the help centre, Files and the pages of their own.
const WEIGHTED = ["src/styles", "src/components/templates", "src/components/help", "src/components/files", "src/pages", "src/views"];

/** Each `file selector weight` a stylesheet or a .vue file's styles write other than 400 or 600, rich headings aside. */
function offScaleWeights() {
  const files = WEIGHTED.flatMap((dir) => readdirSync(path.join(APP, dir), { recursive: true })
    .filter((name) => /\.(css|vue)$/u.test(name)).map((name) => path.join(dir, name)));
  return files.flatMap((file) => {
    const source = readFileSync(path.join(APP, file), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
    const css = file.endsWith(".vue") ? [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map((match) => match[1]).join("\n") : source;
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].flatMap(([, selector, body]) => {
      const weight = /font-weight:\s*([^;]+)/u.exec(body)?.[1].trim();
      if (!weight || weight === "400" || weight === "600") return [];
      if (weight === "700" && selector.trim().startsWith(".mb-rich h1")) return [];
      return [`${file} ${selector.trim()} ${weight}`];
    });
  });
}

test("text is regular (400) or emphasised (600), with 700 only for a heading in a bot's reply", () => {
  assert.deepEqual(offScaleWeights(), []);
});

test("emphasis written as strong or b is 600 too, where the browser would draw 700", () => {
  const css = readFileSync(path.join(APP, "src/styles/mercbot.css"), "utf8");
  assert.match(css, /:where\(strong, b\)\s*\{\s*font-weight:\s*600;\s*\}/u);
});

// The installed app's offline page (src/public/offline.html), drawn like index.html's splash before any theme: its
// title a page's title, 22px at 600, and Try again a button's label, at 400.
test("the offline page's title is a page's title at 600, and its button's label regular", () => {
  const css = readFileSync(path.join(APP, "src/public/offline.html"), "utf8");
  const weight = (selector) => new RegExp(`(?:^|\\n)\\s*${selector}\\s*\\{[^}]*font-weight:\\s*(\\d+)`, "u").exec(css)?.[1];
  assert.deepEqual([weight("h1"), weight("button")], ["600", "400"]);
});
