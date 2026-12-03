import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What some screens' stylesheets promise a person (docs/ui-style.md sections 8, 10 and 12), read from the stylesheets
// themselves, as the client tests draw no styles: the focus ring wherever a field or a card button is reached by
// keyboard, nothing that moves for a person who asks for less motion, a change not told by colour alone, and a bar or a
// slide that fits a phone.
const styles = (file) => {
  const source = readFileSync(new URL(`../../src/components/mercbot/${file}`, import.meta.url), "utf8");
  const css = file.endsWith(".css") ? source : [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map(([, part]) => part).join("\n");
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
};
/** The declarations of the first rule whose selector list includes `selector`, inside `block` when given, as { property: value }. */
function rule(css, selector) {
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (!selectors.split(",").map((entry) => entry.trim()).includes(selector)) continue;
    return Object.fromEntries(body.split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name]) => name));
  }
  return {};
}
/** The rules inside the stylesheet's `@media <query>` blocks, as one stylesheet. */
const media = (css, query) => [...css.matchAll(/@media\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/gu)]
  .filter(([, condition]) => condition.replace(/\s+/gu, " ").trim() === query)
  .map(([, , body]) => body)
  .join("\n");
const RING = { outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" };
const REDUCED = "(prefers-reduced-motion: reduce)";

describe("keyboard focus on fields and card buttons", () => {
  const RINGED = [
    ["MercbotMemberCard.css", ".mb-card__field:focus-visible"],
    ["MercbotTemplateDraft.css", ".mb-tdraft__input:focus-visible"],
    ["MercbotNewBotDialog.css", ".mb-newbot__name:focus-visible"],
    ["MercbotNewBotDialog.css", ".mb-newbot__way:focus-visible"],
    ["MercbotNewBotDialog.css", ".mb-newbot__lead:focus-visible"],
    ["MercbotSettingsVault.vue", ".mb-vault__search:focus-within"],
    ["MercbotSettingsVault.vue", ".mb-item__plain:focus-visible"],
    ["MercbotSettingsVault.vue", ".mb-item__input:focus-within"],
    ["MercbotNewHomeDialog.vue", ".mb-newhome__input:focus-visible"]
  ];
  for (const [file, selector] of RINGED) {
    it(`shows the secondary ring, 2px off: ${selector}`, () => {
      expect(rule(styles(file), selector)).toMatchObject(RING);
    });
  }
});

describe("less motion, when the person asks for it", () => {
  it("a routine's switch flips without sliding its knob", () => {
    const reduced = media(styles("MercbotMemberCard.css"), REDUCED);
    expect([rule(reduced, ".mb-switch").transition, rule(reduced, ".mb-switch__knob").transition]).toEqual(["none", "none"]);
  });

  it("Add bots' steps change without sliding in", () => {
    const reduced = media(styles("MercbotNewBotDialog.css"), REDUCED);
    expect(rule(reduced, ".mb-ctemp-step-enter-from").transform).toBe("none");
    expect(rule(reduced, ".mb-ctemp-step-leave-to").transform).toBe("none");
  });

  it("Change template's steps change without sliding in", () => {
    const reduced = media(styles("MercbotChangeTemplateDialog.css"), REDUCED);
    expect(rule(reduced, ".mb-ctemp-step-enter-from").transform).toBe("none");
    expect(rule(reduced, ".mb-ctemp-step-leave-to").transform).toBe("none");
  });
});

describe("a draft's changed words", () => {
  it("are underlined where added and struck through where removed, not told by their tint alone", () => {
    const css = styles("MercbotTemplateDraft.css");
    expect(rule(css, ".mb-tdraft__diff ins")["text-decoration"]).toBe("underline");
    expect(rule(css, ".mb-tdraft__diff del")["text-decoration"]).toBe("line-through");
  });
});

describe("phone widths", () => {
  it("the Vault's tabs and search wrap onto a second line instead of running off the screen", () => {
    const css = styles("MercbotSettingsVault.vue");
    expect([rule(css, ".mb-vault__bar")["flex-wrap"], rule(css, ".mb-vault__tabs")["flex-wrap"]]).toEqual(["wrap", "wrap"]);
  });

  it("the intro's pictures, boxes and buttons shrink to fit a screen under 480px", () => {
    const narrow = media(styles("MercbotIntro.vue"), "(max-width: 479px)");
    expect(rule(narrow, ".mb-intro__scene").transform).toBe("translateX(-50%) scale(0.72)");
    expect(rule(narrow, ".mb-intro__team").transform).toBe("translateX(-50%) scale(0.72)");
    expect(rule(narrow, ".mb-intro__demo")["max-width"]).toBe("calc(100% - 32px)");
    expect(rule(narrow, ".mb-intro__button")["max-width"]).toBe("calc(100% - 32px)");
    expect(rule(narrow, ".mb-intro__title").padding).toBe("0 16px");
  });
});

/** The rules inside the stylesheet's `@container <query>` blocks, as one stylesheet. */
const container = (css, query) => [...css.matchAll(/@container\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/gu)]
  .filter(([, condition]) => condition.replace(/\s+/gu, " ").trim() === query)
  .map(([, , body]) => body)
  .join("\n");

// What the walks found cut or covered at their widths (User experience pass, D-240 and its follow-ups).
describe("words that show whole", () => {
  it("the sidebar's Connect apps keeps its whole name, its app icons leaving when the button is too narrow for both", () => {
    const css = styles("MercbotSidebar.vue");
    const label = rule(css, ".mb-apps__label");
    expect([label.flex, label["text-overflow"], label["white-space"]]).toEqual(["none", undefined, "nowrap"]);
    expect(rule(css, ".mb-apps--named")["container-type"]).toBe("inline-size");
    expect(rule(container(css, "(max-width: 160px)"), ".mb-apps__icons").display).toBe("none");
  });

  it("Settings' header on a phone shows Help as its icon and wraps rather than reach under Close", () => {
    const css = styles("MercbotSettingsDialog.vue");
    expect(rule(css, ".mb-settings--phone .mb-settings__head")["flex-wrap"]).toBe("wrap");
    expect(rule(css, ".mb-settings--phone .mb-settings__help-words").display).toBe("none");
  });
});
