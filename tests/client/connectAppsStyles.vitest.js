import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Focus, motion and fit in Connect apps, the search palette, Add bots' sets, a page's card and the panels' resize edges
// (docs/ui-style.md sections 8 and 10): every control a person reaches with Tab shows the ring (2px solid secondary, 2px
// off it, or 2px inside where its box would clip it), a switch's knob doesn't slide for someone who asked for less
// motion, and a long confirmation or value wraps rather than being cut off or pushing the dialog sideways. The rules
// are read from the stylesheets themselves: the client tests draw no styles.
const styles = (file) => {
  const source = readFileSync(new URL(`../../src/components/mercbot/${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
  return file.endsWith(".css") ? source : [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map(([, css]) => css).join("\n");
};
/** The declarations of every rule (outside any @media) whose selector list includes `selector`, as one line. */
const ruleFor = (css, selector) => [...css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/gu, "").matchAll(/([^{}]+)\{([^}]*)\}/gu)]
  .filter(([, selectors]) => selectors.split(",").map((entry) => entry.trim()).includes(selector))
  .map(([, , body]) => body.replace(/\s+/gu, " ").trim())
  .join(" ");
/** The rules inside the stylesheet's `@media (prefers-reduced-motion: reduce)` blocks. */
const reducedMotion = (css) => [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/gu)].map(([, body]) => body).join("\n");

const RING = "outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: 2px;";
const RING_INSIDE = "outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: -2px;";

describe("keyboard focus in Connect apps and its neighbours", () => {
  const RINGED = [
    ["MercbotAppsModal.css", ".mb-apps-modal__search input:focus-visible", RING],
    ["MercbotAppsModalDetail.css", ".mb-detail__account-input:focus-visible", RING],
    ["MercbotAppsModalDetail.css", ".mb-field input:focus-visible", RING],
    ["MercbotAppsModalDetail.css", ".mb-field textarea:focus-visible", RING],
    ["MercbotAppsModalDetail.css", ".mb-detail__bin:focus-visible", RING],
    ["MercbotCredentials.css", ".mb-credentials__pill:focus-visible", RING],
    ["MercbotSearchPalette.vue", ".mb-palette__input:focus-visible", RING],
    ["MercbotTeamScreen.vue", ".mb-team__choice:focus-visible", RING],
    ["MercbotPageCard.vue", ".mb-page-card__open:focus-visible", RING_INSIDE],
    ["MercbotDetailsPanel.vue", ".mb-details__resize:focus-visible", RING],
    ["MercbotAppDock.vue", ".mb-dock__resize:focus-visible", RING]
  ];
  for (const [file, selector, ring] of RINGED) {
    it(`shows the secondary ring: ${selector}`, () => {
      expect(ruleFor(styles(file), selector)).toContain(ring);
    });
  }
});

describe("an app's tool switch for someone who asked for less motion", () => {
  // The switch is Mercbot's own (MercbotSwitch.vue, docs/ui-style.md section 6), whose knob stands still then.
  it("moves its knob without sliding", () => {
    const calm = reducedMotion(styles("MercbotSwitch.vue")).replace(/\s+/gu, " ");
    expect(calm).toContain(".mb-toggle__knob { transition: none; }");
  });
});

describe("Connect apps' long words", () => {
  it("wraps a long confirmation in its toast, which grows to hold it", () => {
    const css = styles("MercbotAppsModalDetail.css");
    expect(ruleFor(css, ".mb-apps-toast")).toContain("min-height: 32px;");
    expect(ruleFor(css, ".mb-apps-toast")).not.toMatch(/(^|[^-])height: 32px;/u);
    expect(ruleFor(css, ".mb-apps-toast__text")).not.toContain("white-space: nowrap;");
    expect(ruleFor(css, ".mb-apps-toast__text")).toContain("overflow-wrap: anywhere;");
  });

  it("wraps a long value in an app's information, inside its column", () => {
    const info = ruleFor(styles("MercbotAppsModalDetail.css"), ".mb-detail__info");
    expect(info).toContain("grid-template-columns: 140px minmax(0, 1fr);");
    expect(info).toContain("overflow-wrap: anywhere;");
  });
});
