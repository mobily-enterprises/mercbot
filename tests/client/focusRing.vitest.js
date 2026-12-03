import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The focus ring (docs/ui-style.md, section 10) on every Vuetify button: Vuetify's own stylesheet takes a button's
// outline away (`.v-btn { outline: none }`, in its layer), so a button reached with Tab showed only a faint tint. Mercbot's
// global stylesheet, outside any layer and so above Vuetify's, gives every v-btn the ring on :focus-visible: 2px solid
// secondary, 2px off the button, and 2px inside it in a list's row, whose overflow would clip it. The rules are read
// from the stylesheet itself: the client tests draw no styles.
const css = readFileSync(new URL("../../src/styles/mercbot.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
/** The declarations of the rule whose selector is exactly `selector`, as { property: value }. */
function rule(selector) {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].find(([, selectors]) => selectors.split(",").map((part) => part.trim()).includes(selector));
  return Object.fromEntries((found?.[2] || "").split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name]) => name));
}

describe("a Vuetify button's focus", () => {
  it("is the ring: 2px solid secondary, 2px off the button, on keyboard focus", () => {
    expect(rule(".v-btn:focus-visible")).toEqual({ outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" });
  });

  it("is drawn inside a list row's button, where the row would clip it", () => {
    expect(rule(".v-list-item .v-btn:focus-visible")).toEqual({ "outline-offset": "-2px" });
  });

  it("sits outside every layer, so Vuetify's layered outline: none never wins over it", () => {
    expect(css.includes("@layer")).toBe(false);
  });
});
