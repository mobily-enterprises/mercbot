import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A field on an iPhone or iPad (docs/ui-style.md, section 12): Safari zooms in on a field under 16px as it takes focus,
// so on a touch screen Mercbot's fields are at least 16px. Components set their own fields' size with class rules (the
// help centre's search at 14px, the place picker's at 13px), which outrank a bare `input` rule, so the touch rule says
// `!important`, and only there: on a computer the fields keep their own sizes. Read from the stylesheet itself: the
// client tests draw no styles.
const css = readFileSync(new URL("../../src/styles/mercbot.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

/** The declarations of the fields' rule inside Safari's touch-screen query, as { property: value }. */
function touchFieldRule() {
  const found = /@supports \(-webkit-touch-callout: none\) \{\s*@media \(pointer: coarse\) \{\s*input,\s*textarea,\s*select\s*\{([^{}]*)\}/u.exec(css);
  return Object.fromEntries((found?.[1] || "").split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name]) => name));
}

describe("a field on an iPhone or iPad", () => {
  it("is at least 16px over any component's own smaller size, so Safari doesn't zoom in on it", () => {
    expect(touchFieldRule()).toEqual({ "font-size": "max(16px, 1em) !important" });
  });
});
