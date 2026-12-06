import { describe, expect, it } from "vitest";
import { media, stylesOf } from "./componentStyles.js";

// Focus, motion and fit in Connect apps, the search palette, Add bots' sets, a page's card and the panels' resize edges
// (docs/ui-style.md sections 8 and 10): every control a person reaches with Tab shows the ring (2px solid secondary, 2px
// off it, or 2px inside where its box would clip it), a switch's knob doesn't slide for someone who asked for less
// motion, and a long confirmation or value wraps rather than being cut off or pushing the dialog sideways. The rules
// are read from the stylesheets themselves: the client tests draw no styles.
/** The declarations of every rule (outside any @media) whose selector list includes `selector`, as one line. */
const ruleFor = (css, selector) => [...css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/gu, "").matchAll(/([^{}]+)\{([^}]*)\}/gu)]
  .filter(([, selectors]) => selectors.split(",").map((entry) => entry.trim()).includes(selector))
  .map(([, , body]) => body.replace(/\s+/gu, " ").trim())
  .join(" ");

const RING = "outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: 2px;";
const RING_INSIDE = "outline: 2px solid rgb(var(--v-theme-secondary)); outline-offset: -2px;";

describe("keyboard focus in Connect apps and its neighbours", () => {
  const RINGED = [
    ["MercbotAppsModalDetail.css", ".mb-detail__bin:focus-visible", RING],
    ["MercbotCredentials.css", ".mb-credentials__pill:focus-visible", RING],
    ["MercbotTeamScreen.vue", ".mb-team__choice:focus-visible", RING],
    ["MercbotPageCard.vue", ".mb-page-card__open:focus-visible", RING_INSIDE],
    ["MercbotDetailsPanel.vue", ".mb-details__resize:focus-visible", RING],
    ["MercbotAppDock.vue", ".mb-dock__resize:focus-visible", RING]
  ];
  for (const [file, selector, ring] of RINGED) {
    it(`shows the secondary ring: ${selector}`, () => {
      expect(ruleFor(stylesOf(file), selector)).toContain(ring);
    });
  }
});

describe("an app's tool switch for someone who asked for less motion", () => {
  // The switch is Mercbot's own (MercbotSwitch.vue, docs/ui-style.md section 6), whose knob stands still then.
  it("moves its knob without sliding", () => {
    const calm = media(stylesOf("MercbotSwitch.vue"), "(prefers-reduced-motion: reduce)").replace(/\s+/gu, " ");
    expect(calm).toContain(".mb-toggle__knob { transition: none; }");
  });
});

describe("Connect apps' long words", () => {
  it("wraps a long confirmation in its toast, which grows to hold it", () => {
    const css = stylesOf("MercbotAppsModalDetail.css");
    expect(ruleFor(css, ".mb-apps-toast")).toContain("min-height: 32px;");
    expect(ruleFor(css, ".mb-apps-toast")).not.toMatch(/(^|[^-])height: 32px;/u);
    expect(ruleFor(css, ".mb-apps-toast__text")).not.toContain("white-space: nowrap;");
    expect(ruleFor(css, ".mb-apps-toast__text")).toContain("overflow-wrap: anywhere;");
  });

  it("wraps an account's long address in its line, and in who uses it, rather than pushing the page sideways", () => {
    const css = stylesOf("MercbotAppsModalDetail.css");
    expect([ruleFor(css, ".mb-detail__account-text"), ruleFor(css, ".mb-detail__home")]).toEqual([
      expect.stringContaining("overflow-wrap: anywhere;"),
      expect.stringContaining("overflow-wrap: anywhere;")
    ]);
  });

  it("wraps a Vault item's long website or username in its row, beside its buttons", () => {
    expect(ruleFor(stylesOf("MercbotSettingsVault.vue"), ".mb-vault__row .mb-set-row__text")).toContain("overflow-wrap: anywhere;");
  });

  it("gives the search its own full-width row on a phone, Bot templates under it, and its results the field's width", () => {
    // On a phone (usePhone, under 600px: the modal's --phone class) the row wraps and the search takes all of it; its
    // results hang from the field's left to its right edge. On a computer the row is as before: the search grows beside
    // Bot templates.
    const css = stylesOf("MercbotAppsModal.css");
    expect([ruleFor(css, ".mb-apps-modal--phone .mb-apps-modal__search-row"), ruleFor(css, ".mb-apps-modal--phone .mb-apps-modal__search")]).toEqual([
      expect.stringContaining("flex-wrap: wrap;"),
      expect.stringContaining("flex-basis: 100%;")
    ]);
    expect(ruleFor(css, ".mb-apps-modal__results")).toMatch(/position: absolute;.*right: 0; left: 0;/u);
    expect(ruleFor(css, ".mb-apps-modal__search")).toBe("position: relative; flex: 1;");
  });

  it("wraps a long value in an app's information, inside its column", () => {
    const info = ruleFor(stylesOf("MercbotAppsModalDetail.css"), ".mb-detail__info");
    expect(info).toContain("grid-template-columns: 140px minmax(0, 1fr);");
    expect(info).toContain("overflow-wrap: anywhere;");
  });
});
