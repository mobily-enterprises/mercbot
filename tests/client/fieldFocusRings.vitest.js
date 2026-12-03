import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The text fields Mercbot draws itself turn off the browser's own focus outline; each one takes the shared focus ring in
// its place on keyboard focus (docs/ui-style.md, section 10): 2px solid `secondary`, set 2px off, so a person moving by
// keyboard always sees where they are. Read from each one's styles.
const styles = (file) => {
  // A file named by its path under src/, or under src/components/mercbot/ by its name alone.
  const source = readFileSync(new URL(`../../src/${file.includes("/") ? file : `components/mercbot/${file}`}`, import.meta.url), "utf8");
  const css = file.endsWith(".css") ? source : [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map(([, rules]) => rules).join("\n");
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
};
/** The declarations of the rule whose selector list includes `selector`, as one line. */
const ruleFor = (css, selector) => {
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/gu)) {
    if (selectors.split(",").map((entry) => entry.trim()).includes(selector)) return body.replace(/\s+/gu, " ").trim();
  }
  return "";
};

const FIELDS = [
  ["MercbotChatPanel.css", ".mb-find__input:focus-visible"],
  ["MercbotKnowledgeSection.css", ".mb-kedit__input:focus-visible"],
  ["MercbotDescribeBox.vue", ".mb-describe__box:focus-visible"],
  ["MercbotSettingsPermissions.vue", ".mb-perm__input:focus-visible"],
  ["MercbotDetailsInstructions.css", ".mb-instructions__box:focus-visible"],
  // The message box draws no ring of its own: its rounded box takes it while the field has the keyboard.
  ["MercbotChatPanel.css", ".mb-composer:has(.mb-composer__input:focus-visible)"]
];

describe("Mercbot's own text fields on keyboard focus", () => {
  for (const [file, selector] of FIELDS) {
    it(`show the secondary focus ring: ${selector}`, () => {
      expect(ruleFor(styles(file), selector)).toContain("outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: 2px;");
    });
  }

  // A list's search field, at the top of its menu, whose edges would clip a ring set 2px off: drawn 2px inside instead.
  it("a settings list's search field shows the ring inside its menu", () => {
    expect(ruleFor(styles("MercbotSettingsSelect.vue"), ".mb-select__search:focus-within")).toBe("outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: -2px;");
  });

  it("the composer's Public or Private mark sets its ring 2px off, as every ring is", () => {
    expect(ruleFor(styles("MercbotChatPanel.css"), ".mb-composer__kind:focus-visible")).toBe("outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: 2px;");
  });
});
