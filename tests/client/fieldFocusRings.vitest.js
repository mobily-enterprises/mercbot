import { describe, expect, it } from "vitest";
import { stylesOf } from "./componentStyles.js";
import { withFieldCorners } from "../../src/theme/index.js";

// Mercbot's form fields are Vuetify's (docs/ui-style.md, section 6), with the field's own focused outline and the small
// radius, 8px, which the theme gives every text field, text area and select (withFieldCorners). The one text field Mercbot
// still draws itself, the composer, turns off the browser's own focus outline and takes the shared focus ring in its place
// on keyboard focus (section 10): 2px solid `secondary`, set 2px off. Read from its styles.

/** The declarations of the rule whose selector list includes `selector`, as one line. */
const ruleFor = (css, selector) => {
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/gu)) {
    if (selectors.split(",").map((entry) => entry.trim()).includes(selector)) return body.replace(/\s+/gu, " ").trim();
  }
  return "";
};

const FIELDS = [
  // The message box draws no ring of its own: its rounded box takes it while the field has the keyboard.
  ["MercbotChatPanel.css", ".mb-composer:has(.mb-composer__input:focus-visible)"]
];

describe("Mercbot's form fields", () => {
  for (const [file, selector] of FIELDS) {
    it(`show the secondary focus ring: ${selector}`, () => {
      expect(ruleFor(stylesOf(file), selector)).toContain("outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: 2px;");
    });
  }

  it("every text field, text area and select takes the small radius, 8px, keeping the theme's other defaults", () => {
    const { defaults } = withFieldCorners({ defaults: { VTextField: { color: "primary", variant: "outlined" }, VBtn: { rounded: "pill" } } });
    expect(["VTextField", "VTextarea", "VSelect", "VAutocomplete", "VCombobox"].map((name) => defaults[name].rounded)).toEqual(["lg", "lg", "lg", "lg", "lg"]);
    expect([defaults.VTextField.variant, defaults.VBtn.rounded]).toEqual(["outlined", "pill"]);
  });

  it("the composer's Public or Private mark sets its ring 2px off, as every ring is", () => {
    expect(ruleFor(stylesOf("MercbotChatPanel.css"), ".mb-composer__kind:focus-visible")).toBe("outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: 2px;");
  });
});
