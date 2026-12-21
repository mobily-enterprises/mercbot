import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { media, rule, stylesOf } from "./componentStyles.js";

// What some screens' stylesheets promise a person (docs/ui-style.md sections 8, 10 and 12), read from the stylesheets
// themselves, as the client tests draw no styles: the focus ring wherever a field or a card button is reached by
// keyboard, nothing that moves for a person who asks for less motion, a change not told by colour alone, and a bar or a
// slide that fits a phone.
/** A shell screen's source, as written. */
const source = (file) => readFileSync(new URL(`../../src/components/mercbot/${file}`, import.meta.url), "utf8");
const RING = { outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" };
const REDUCED = "(prefers-reduced-motion: reduce)";

describe("keyboard focus on fields and card buttons", () => {
  const RINGED = [
    ["MercbotNewBotDialog.css", ".mb-newbot__way:focus-visible"],
    ["MercbotNewBotDialog.css", ".mb-newbot__lead:focus-visible"],
    ["MercbotPageWebsite.vue", ".mb-page-site__link:focus-visible"],
    ["MercbotVaultItemDialog.vue", ".mb-item__link:focus-visible"],
    ["MercbotTeamScreen.vue", ".mb-team__describe:focus-visible"]
  ];
  for (const [file, selector] of RINGED) {
    it(`shows the secondary ring, 2px off: ${selector}`, () => {
      expect(rule(stylesOf(file), selector)).toMatchObject(RING);
    });
  }
});

describe("the Vault's rows on their way", () => {
  // A placeholder row stands for the row that replaces it: a 20px label line and an 18px description line, beside a
  // button of a real row's size, which makes both rows 56px (8px above and below its 40px), so the list doesn't move
  // when it arrives (settingsStates.vitest.js).
  const px = (value) => Number.parseFloat(value || "0");
  const lineOf = (declarations) => px(declarations.height) + px(declarations["margin-top"]) + px(declarations["margin-bottom"]);
  it("draws each placeholder line the height of the line it stands for", () => {
    const css = stylesOf("MercbotSettingsVault.vue");
    expect([lineOf(rule(css, ".mb-vault__bone--label")), lineOf(rule(css, ".mb-vault__bone--description"))]).toEqual([20, 18]);
  });
});

describe("Mercbot's switch for a finger", () => {
  it("answers a press 48px square around its 36×20 track, which looks the same", () => {
    const css = stylesOf("MercbotSwitch.vue");
    expect([rule(css, ".mb-toggle").width, rule(css, ".mb-toggle").height, rule(css, ".mb-toggle").position]).toEqual(["36px", "20px", "relative"]);
    expect(rule(css, ".mb-toggle::before")).toMatchObject({ content: '""', position: "absolute", inset: "-14px -6px" });
  });
});

describe("less motion, when the person asks for it", () => {
  it("Mercbot's switch, a routine's on a bot's card and an app's tools' too, flips without sliding its knob", () => {
    const reduced = media(stylesOf("MercbotSwitch.vue"), REDUCED);
    expect([rule(reduced, ".mb-toggle").transition, rule(reduced, ".mb-toggle__knob").transition]).toEqual(["none", "none"]);
  });

  it("Add bots' steps change without sliding in", () => {
    const reduced = media(stylesOf("MercbotNewBotDialog.css"), REDUCED);
    expect(rule(reduced, ".mb-ctemp-step-enter-from").transform).toBe("none");
    expect(rule(reduced, ".mb-ctemp-step-leave-to").transform).toBe("none");
  });

  it("Change template's steps change without sliding in", () => {
    const reduced = media(stylesOf("MercbotChangeTemplateDialog.css"), REDUCED);
    expect(rule(reduced, ".mb-ctemp-step-enter-from").transform).toBe("none");
    expect(rule(reduced, ".mb-ctemp-step-leave-to").transform).toBe("none");
  });
});

// The design guide's rules a screen's source shows (docs/ui-style.md; UI pass, 3 Dec): the type scale's sizes and its two
// weights, the link role for links and the shared pill and switch, one phone breakpoint, and the radii of section 4.
describe("the design guide, in the shell's screens", () => {
  const SCREENS = [
    "MercbotAppsModal.css", "MercbotAppsModalDetail.css", "MercbotMemberCard.css", "MercbotChatList.css", "MercbotChatRow.vue",
    "MercbotSidebarRow.vue", "MercbotSearchPalette.vue", "MercbotNewBotDialog.css", "MercbotTeamScreen.vue", "MercbotTemplateDraft.css",
    "MercbotHandoverCard.vue", "MercbotPageWebsite.vue", "MercbotPageShare.vue", "MercbotPageCard.vue", "MercbotConfirmDialog.vue",
    "MercbotConnectExplainer.vue", "MercbotNotifyNudge.vue", "MercbotRoomProposal.vue", "MercbotAppDock.vue", "MercbotSettingsVault.vue", "MercbotVaultItemDialog.vue",
    "MercbotVaultCard.vue", "MercbotVaultShown.vue",
    "MercbotSettingsCommonKnowledge.vue", "MercbotBotMain.vue", "MercbotSettingsRecurringTasks.vue", "MercbotSpendingReport.vue",
    "MercbotMarkdownPage.vue", "MercbotCredentials.css", "MercbotRecurringTaskRow.vue"
  ];
  it("sizes text on the type scale, from 11px, at 400 and 600 only (section 2)", () => {
    const off = SCREENS.flatMap((file) => [...stylesOf(file).matchAll(/font-size:\s*([0-9]+)px|font-weight:\s*([0-9]+)|font:\s*([0-9]+)\s+([0-9]+)px/gu)]
      .filter(([, size, weight, shortWeight, shortSize]) => Number(size || shortSize) < 11 || [500, 700].includes(Number(weight || shortWeight)))
      .map(([found]) => `${file}: ${found}`));
    expect(off).toEqual([]);
  });

  it("takes the link role, never the accent, for what reads as a link (section 1)", () => {
    const LINKS = [
      ["MercbotSettingsRecurringTasks.vue", ".mb-tasks__where"], ["MercbotRecurringTaskRow.vue", ".mb-tasks__where"], ["MercbotTeamScreen.vue", ".mb-team__describe"],
      ["MercbotPageWebsite.vue", ".mb-page-site__link"], ["MercbotSettingsCommonKnowledge.vue", ".mb-common__link"],
      ["MercbotBotMain.vue", ".mb-bot-main__link"], ["MercbotMemberCard.css", ".mb-routines__all"]
    ];
    expect(LINKS.map(([file, selector]) => rule(stylesOf(file), selector).color)).toEqual(LINKS.map(() => "rgb(var(--v-theme-link))"));
  });

  it("writes its one phone breakpoint as 599px (section 7)", () => {
    // Every width a screen's styles change at, by file: the phone's, 599px, and no other.
    const widths = SCREENS.flatMap((file) => [...stylesOf(file).matchAll(/@media[^{]*\((?:max|min)-width:\s*([^)]+)\)/gu)].map(([, width]) => `${file}: ${width.trim()}`));
    expect(widths.filter((entry) => !entry.endsWith(": 599px")), "a width other than the phone's").toEqual([]);
    expect(widths.filter((entry) => /^Mercbot(SpendingReport|MarkdownPage)\.vue:/u.test(entry))).toEqual(["MercbotSpendingReport.vue: 599px", "MercbotMarkdownPage.vue: 599px"]);
  });

  it("gives its rows, fields and cards the guide's radii, 8 and 12px, never 6, 10 or 14 but on a pill half its height (section 4)", () => {
    const odd = SCREENS.flatMap((file) => [...stylesOf(file).matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
      .filter(([, , body]) => {
        const radius = /border-radius:\s*(6|10|14)px/u.exec(body)?.[1];
        const height = /(?:^|[;\s])height:\s*(\d+)px/u.exec(body)?.[1];
        return radius && Number(height) !== Number(radius) * 2;
      })
      .map(([, selector]) => `${file}: ${selector.trim()}`));
    expect(odd).toEqual([]);
  });
});

describe("the shared controls, in the shell's screens", () => {
  it("turns a recurring task on and off with Mercbot's switch, never Vuetify's (section 6)", () => {
    // Settings → Recurring tasks, a chat's details and a bot's card draw each task with the shared row.
    expect(source("MercbotRecurringTaskRow.vue")).not.toMatch(/<v-switch\b/u);
    expect(source("MercbotRecurringTaskRow.vue")).toMatch(/<MercbotSwitch\b/u);
  });

  it("draws no flat or tonal v-btn: filled buttons are the pill (section 6)", () => {
    const files = ["MercbotChatComputer.vue", "MercbotRoomProposal.vue", "MercbotShellLoading.vue", "MercbotNotifyNudge.vue"];
    expect(files.filter((file) => /<v-btn\b[^>]*variant="(flat|tonal)"/u.test(source(file)))).toEqual([]);
  });

  it("puts its own dialogs in the shared dialog frame (section 6)", () => {
    const files = ["MercbotConfirmDialog.vue", "MercbotPageShare.vue", "MercbotPageVersions.vue", "MercbotConnectExplainer.vue", "MercbotVaultItemDialog.vue", "MercbotNotifyNudge.vue"];
    expect(files.filter((file) => !/<MercbotDialogFrame\b/u.test(source(file)) || /<v-dialog\b/u.test(source(file)))).toEqual([]);
  });
});

describe("a draft's changed words", () => {
  it("are underlined where added and struck through where removed, not told by their tint alone", () => {
    const css = stylesOf("MercbotTemplateDraft.css");
    expect(rule(css, ".mb-tdraft__diff ins")["text-decoration"]).toBe("underline");
    expect(rule(css, ".mb-tdraft__diff del")["text-decoration"]).toBe("line-through");
  });
});

describe("phone widths", () => {
  it("the Vault's tabs and search wrap onto a second line instead of running off the screen, its tabs scrolling in their row", () => {
    const css = stylesOf("MercbotSettingsVault.vue");
    expect(rule(css, ".mb-vault__bar")["flex-wrap"]).toBe("wrap");
    expect(source("MercbotSettingsVault.vue")).toMatch(/<v-tabs\b[^>]*class="mb-tabs mb-vault__tabs"/u);
  });

  it("the intro's pictures, boxes and buttons shrink to fit a phone, under 600px (Front page)", () => {
    const narrow = media(stylesOf("MercbotIntro.vue"), "(max-width: 599px)");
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
  it("an app tile's Has updates! stays on one line in a phone's narrow tile", () => {
    expect(rule(stylesOf("components/apps/AppsHome.vue"), ".apps-home__update")["white-space"]).toBe("nowrap");
  });

  it("the sidebar's Connect accounts keeps its whole name, its app icons leaving when the button is too narrow for both", () => {
    const css = stylesOf("MercbotSidebar.vue");
    const label = rule(css, ".mb-apps__label");
    expect([label.flex, label["text-overflow"], label["white-space"]]).toEqual(["none", undefined, "nowrap"]);
    expect(rule(css, ".mb-apps--named")["container-type"]).toBe("inline-size");
    expect(rule(container(css, "(max-width: 172px)"), ".mb-apps__icons").display).toBe("none");
  });

  it("Settings' header on a phone shows Help as its icon and wraps rather than reach under Close", () => {
    const css = stylesOf("MercbotSettingsDialog.vue");
    expect(rule(css, ".mb-settings--phone .mb-settings__head")["flex-wrap"]).toBe("wrap");
    expect(rule(css, ".mb-settings--phone .mb-settings__help-words").display).toBe("none");
  });
});

// The UI pass's follow-ups (builder UF-B, 3 Dec 2026): one control drawn one way, as docs/ui-style.md names it.
describe("the UI pass's follow-ups in the shell", () => {
  const template = (file) => /<template>([\s\S]*)<\/template>/u.exec(source(file))?.[1] || "";
  const shared = stylesOf("styles/mercbot.css");

  it("Mercbot's switch looks disabled as section 1 says: on-surface at 12% for its track and 38% for its knob, not faded", () => {
    const css = stylesOf("MercbotSwitch.vue");
    expect(rule(css, '.mb-toggle[aria-disabled="true"]')).toMatchObject({ background: "rgba(var(--v-theme-on-surface), 0.12)" });
    expect(rule(css, '.mb-toggle[aria-disabled="true"]').opacity).toBeUndefined();
    expect(rule(css, '.mb-toggle[aria-disabled="true"] .mb-toggle__knob').background).toBe("rgba(var(--v-theme-on-surface), 0.38)");
  });

  it("a routine's switch on a bot's card and an app's tools' switches are Mercbot's switch, not copies (section 6)", () => {
    // A bot's card draws its routines with the shared recurring-task row, whose switch it is.
    expect(/<MercbotRecurringTaskRow\b/u.test(template("MercbotMemberCard.vue"))).toBe(true);
    expect([template("MercbotRecurringTaskRow.vue"), template("MercbotAppsModal.vue")].map((html) => [/role="switch"/u.test(html), /<MercbotSwitch\b/u.test(html)]))
      .toEqual([[false, true], [false, true]]);
    expect(stylesOf("MercbotMemberCard.css")).not.toMatch(/\.mb-switch\b/u);
    expect(stylesOf("MercbotAppsModalDetail.css")).not.toMatch(/\.mb-tools__switch\b/u);
  });

  it("a bot's card and the Vault show their sections as Vuetify's tabs, as chat details do (section 6)", () => {
    for (const file of ["MercbotMemberCard.vue", "MercbotSettingsVault.vue", "MercbotChatDetails.vue"]) {
      expect([file, /<v-tabs\b[^>]*class="mb-tabs\b/u.test(template(file)), /role="tab"/u.test(template(file))]).toEqual([file, true, false]);
    }
    expect(rule(shared, ".mb-tabs .v-tab")).toMatchObject({ "font-size": "13px" });
  });

  it("names a sidebar row at 15px, as section 2 names list names", () => {
    expect(rule(stylesOf("MercbotSidebarRow.vue"), ".mb-row__name")["font-size"]).toBe("15px");
  });

  it("the intro's buttons are the Front page's 48px pill, the main one dark", () => {
    expect(template("MercbotIntro.vue")).toMatch(/<MercbotPill[^>]*tone="dark"[^>]*class="mb-intro__button mb-intro__button--next"/u);
    expect(rule(stylesOf("MercbotIntro.vue"), ".mb-intro__button")).toMatchObject({ height: "48px", "border-radius": "24px", "font-size": "15px", "font-weight": "600" });
    expect(stylesOf("MercbotIntro.vue")).not.toMatch(/max-width:\s*479px/u);
  });

  it("a bot's card's text links are the link role at 600, as Instructions' Show all is", () => {
    const css = stylesOf("MercbotMemberCard.css");
    for (const selector of [".mb-card__more", ".mb-library__show-more", ".mb-routines__all"]) {
      expect([selector, rule(css, selector).color, rule(css, selector)["font-weight"]]).toEqual([selector, "rgb(var(--v-theme-link))", "600"]);
    }
  });

  it("a filter's chips are the one pill chip, in Connect accounts and in the gallery (section 6)", () => {
    const gallery = readFileSync(new URL("../../src/components/templates/TemplateBrowser.vue", import.meta.url), "utf8");
    expect([/class="mb-filter-chip"/u.test(gallery), /class="mb-filter-chip"/u.test(template("MercbotAppsModal.vue"))]).toEqual([true, true]);
    expect(gallery).not.toMatch(/\.mb-tbrowse__chip\b/u);
    expect(stylesOf("MercbotAppsModal.css")).not.toMatch(/\.mb-chip-filter\b/u);
    expect(rule(shared, ".mb-filter-chip")).toMatchObject({ height: "32px", "border-radius": "16px", "font-size": "13px", border: "1px solid rgb(var(--v-theme-outline-variant))" });
    expect(rule(shared, '.mb-filter-chip[aria-pressed="true"]').background).toBe("rgb(var(--v-theme-secondary-container))");
    expect(rule(shared, ".mb-filter-chip:focus-visible")).toMatchObject(RING);
  });
});
