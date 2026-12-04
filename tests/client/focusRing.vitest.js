import { describe, expect, it } from "vitest";
import { rule, stylesOf } from "./componentStyles.js";

// The focus ring (docs/ui-style.md, section 10) on every Vuetify button: Vuetify's own stylesheet takes a button's
// outline away (`.v-btn { outline: none }`, in its layer), so a button reached with Tab showed only a faint tint. Mercbot's
// global stylesheet, outside any layer and so above Vuetify's, gives every v-btn the ring on :focus-visible: 2px solid
// secondary, 2px off the button, and 2px inside it in a list's row, whose overflow would clip it. The rules are read
// from the stylesheet itself: the client tests draw no styles.
const css = stylesOf("styles/mercbot.css");

describe("a Vuetify button's focus", () => {
  it("is the ring: 2px solid secondary, 2px off the button, on keyboard focus", () => {
    expect(rule(css, ".v-btn:focus-visible")).toEqual({ outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" });
  });

  it("is drawn inside a list row's button, where the row would clip it", () => {
    expect(rule(css, ".v-list-item .v-btn:focus-visible")).toEqual({ "outline-offset": "-2px" });
  });

  it("sits outside every layer, so Vuetify's layered outline: none never wins over it", () => {
    expect(css.includes("@layer")).toBe(false);
  });
});
