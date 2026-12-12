import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkStyle } from "../../packages/apps/src/server/appStyle.js";
import { DEFAULT_THEME, __testables, appLook, checkTheme, effectiveTheme, onColor } from "../../packages/apps/src/shared/theme/index.js";

const { contrast } = __testables;

// App themes (D-35, stage 3): fixed choices, a colour that seeds the app's scheme, readable text.
test("a theme is fixed choices and a colour, in light, dark or each person's own mode, and anything else is refused in words", () => {
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME }), []);
  assert.equal(DEFAULT_THEME.mode, "system", "light or dark follows each person's own choice");
  // The scheme's tones, not the colour itself, are drawn, so a pale or a dark colour works in either mode.
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME, color: "#FFEE58", mode: "light" }), []);
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME, color: "#1C1C1C", mode: "dark" }), []);
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME, font: "comic" }), ["font must be one of: system, classic, serif, rounded."]);
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME, css: "body{}" }), ['"css" isn\'t a theme setting.']);
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME, color: "blue" }), ["The colour must look like #1E86FC."]);
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME, logo: "data:image/svg+xml;base64,PHN2Zz4=" }), ["The logo must be a PNG, JPEG or WebP picture."], "no SVG (it could carry script)");
  assert.deepEqual(checkTheme({ ...DEFAULT_THEME, logo: `data:image/png;base64,${"A".repeat(300000)}` }), ["The logo must be 200 KB or smaller."]);
  assert.deepEqual(checkTheme({ density: "compact" }, { partial: true }), [], "an app's override is partial");
});

test("a theme sent as nothing (null) is refused in words, as an empty one is, never a server error", () => {
  // Each setting missing is named as a person reads it (never "Choose a corners.").
  const empty = checkTheme({});
  assert.deepEqual(empty, ["Choose a mode.", "Choose a font.", "Choose the corners.", "Choose a density.", "Choose a colour."]);
  assert.deepEqual(checkTheme(null), empty);
  assert.deepEqual(checkTheme(null, { partial: true }), []);
});

test("text on a colour is white on a dark one and black on a pale one, by contrast", () => {
  assert.equal(onColor("#1C1C1C"), "#FFFFFF");
  assert.equal(onColor("#FFEE58"), "#000000");
  assert.equal(contrast("#FFFFFF", "#000000"), 21);
});

test("a theme's override replaces only the settings it gives", () => {
  assert.deepEqual(effectiveTheme({ ...DEFAULT_THEME, corners: "round" }, { color: "#0B7A5B" }), { ...DEFAULT_THEME, corners: "round", color: "#0B7A5B" });
});

test("an app wears its own colour until the home chooses a look, then the home's; its own look's colour wins over both", () => {
  assert.equal(appLook(null, { color: "#0B7A5B" }).color, "#0B7A5B");
  assert.equal(appLook(null, { color: null }).color, DEFAULT_THEME.color);
  const home = { ...DEFAULT_THEME, color: "#AA3300", corners: "round" };
  assert.deepEqual([appLook(home, { color: "#0B7A5B" }).color, appLook(home, { color: "#0B7A5B" }).corners], ["#AA3300", "round"]);
  assert.equal(appLook(home, { color: "#0B7A5B", theme: { color: "#123456" } }).color, "#123456");
  assert.equal(appLook(null, { color: "#0B7A5B", theme: { density: "compact" } }).density, "compact");
});

test("an app's style may not restyle the platform's parts, use colours of its own or force a rule (D-179)", async () => {
  const refused = (css) => checkStyle(css, { rails: true }).errors.map((error) => `${error.path}: ${error.message}`);
  const OWN_COLOUR = "is a colour of the app's own: use the theme's colours, which follow its colour, the home's look and dark mode: rgb(var(--v-theme-primary)), rgba(var(--v-theme-on-surface), 0.6), --v-theme-primary-container, --v-theme-error and the rest.";
  assert.deepEqual(refused(".v-btn { border-radius: 999px }"), [
    "style (line 1): \".v-btn\" restyles one of the platform's parts: the platform draws its own parts (buttons, cards, chips, fields, lists, tables, progress bars), the Material 3 way in every app and in dark mode: leave them be, and style only what's inside your own parts, by their classes (.x-…)."
  ]);
  assert.deepEqual(refused(".x-hero { color: #6D28D9 }"), [`style (line 1): "color: #6D28D9" ${OWN_COLOUR}`]);
  assert.deepEqual(refused(".x-hero { background: linear-gradient(90deg, rgba(109, 40, 217, 0.2), transparent) }"), [`style (line 1): "background: linear-gradient(90deg, rgba(109, 40, 217, 0.2), transparent)" ${OWN_COLOUR}`]);
  assert.deepEqual(refused(".x-note { color: rgb(var(--v-theme-primary)) !important }"), ["style (line 1): \"color: … !important\" fights the platform's own styles: leave !important out, and style your own parts."]);
  // The theme's own colours, inside the app's own parts, are welcome; a public view's style isn't on the rail.
  assert.deepEqual(refused(".x-lesson-text { color: rgb(var(--v-theme-on-surface)); background: rgba(var(--v-theme-primary-container), 0.6) }"), []);
  assert.deepEqual(checkStyle(".v-btn { color: #fff !important }").errors, []);
  // The Builder's guide shows a style the rail takes, as a bot copies it.
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  const example = JSON.parse(/^- Example: "style": (".*")$/mu.exec(skill)[1]);
  assert.deepEqual(refused(example), []);
});
