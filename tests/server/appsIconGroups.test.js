import assert from "node:assert/strict";
import test from "node:test";
import { APP_ICON_GROUPS, APP_ICON_NAMES, isAppIcon } from "../../packages/apps/src/shared/appIcons.js";

// The icon picker's sections (appIcons.js): each a list of icons an app may wear, so no tile is blank; each icon in one
// section at most; the first fifteen, the plainest, in none; and every other icon in one.
const grouped = Object.values(APP_ICON_GROUPS).flat();

test("every icon in the picker's sections is an icon an app may wear", () => {
  assert.deepEqual(grouped.filter((name) => !isAppIcon(name)), []);
});

test("no icon is in two of the picker's sections", () => {
  assert.deepEqual(grouped.filter((name, index) => grouped.indexOf(name) !== index), []);
});

test("the first fifteen icons are in no section, and every other icon is in one", () => {
  const plainest = APP_ICON_NAMES.slice(0, 15);
  assert.deepEqual(plainest.filter((name) => grouped.includes(name)), []);
  assert.deepEqual([...plainest, ...grouped].sort(), [...APP_ICON_NAMES].sort());
});
