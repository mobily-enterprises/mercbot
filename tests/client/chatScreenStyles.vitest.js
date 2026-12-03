import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What the chat's screens, its cards, chat details, Settings and their dialogs promise by docs/ui-style.md, read from the
// components themselves, as the client tests draw no styles: sizes on the type scale and weights of 400 and 600
// (section 2), the radius of what a thing is (section 4), two shadows only (section 5), the shared pill, switch and
// skeleton rather than look-alikes (sections 6 and 9), the secondary focus ring (section 10), less motion when asked
// (section 8) and the one phone breakpoint (section 7).
const source = (file) => readFileSync(new URL(`../../src/components/mercbot/${file}`, import.meta.url), "utf8");
const styles = (file) => {
  const text = source(file);
  const css = file.endsWith(".css") ? text : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gu)].map(([, part]) => part).join("\n");
  return css.replace(/\/\*[\s\S]*?\*\//gu, "");
};
const template = (file) => /<template>([\s\S]*)<\/template>/u.exec(source(file))?.[1] || "";
/** The declarations of every rule whose selector list includes `selector`, later ones winning, as { property: value }. */
function rule(css, selector) {
  const declared = {};
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (!selectors.split(",").map((entry) => entry.trim()).includes(selector)) continue;
    Object.assign(declared, Object.fromEntries(body.split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name]) => name)));
  }
  return declared;
}
/** Whether a template uses `name` as a class of its own (not as the start of a longer one). */
const usesClass = (html, name) => new RegExp(`[\\s"']${name}(?![\\w-])`, "u").test(html);
const media = (css, query) => [...css.matchAll(/@media\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/gu)]
  .filter(([, condition]) => condition.replace(/\s+/gu, " ").trim() === query)
  .map(([, , body]) => body)
  .join("\n");
const RING = { outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" };
const REDUCED = "(prefers-reduced-motion: reduce)";

const SCREENS = [
  "MercbotChatPanel.css", "MercbotTimeline.css", "MercbotTimelineCards.css", "MercbotChatDetails.vue", "MercbotFileViewer.vue",
  "MercbotLiveView.vue", "MercbotCallBar.vue", "MercbotSettingsDialog.vue", "MercbotChangeTemplateDialog.css",
  "MercbotKnowledgeSection.css", "MercbotRoomsMemorySection.css", "MercbotDetailsInstructions.css", "MercbotDiscussionCard.vue",
  "MercbotRequestCard.vue", "MercbotDraftCard.vue", "MercbotTodoCard.vue", "MercbotVoiceMemo.vue", "MercbotWorkingScreen.vue",
  "MercbotPageView.vue", "MercbotTemplateTag.vue", "MercbotAppDevice.vue", "MercbotAboutDialog.vue", "MercbotSidebar.vue",
  "MercbotHomeSwitcher.vue", "MercbotAppSwitcher.vue", "MercbotChatAvatar.vue", "MercbotInviteDialog.vue", "MercbotPlanReview.vue",
  "MercbotGithubRepoPick.vue", "MercbotDescribeBox.vue", "MercbotNewChat.vue", "MercbotSecureForm.vue", "MercbotLightbox.vue",
  "MercbotHomeName.vue", "MercbotVncScreen.vue"
];

describe("type: the scale's sizes, 400 and 600 (section 2)", () => {
  for (const file of SCREENS) {
    it(`${file} sets no weight of 500 or 700`, () => {
      expect(styles(file).match(/font-weight:\s*(500|700)\b/gu) || []).toEqual([]);
    });
    it(`${file} sizes its text on the scale`, () => {
      const sizes = [...styles(file).matchAll(/font-size:\s*([\d.]+)px/gu)].map(([, size]) => Number(size));
      expect(sizes.filter((size) => ![11, 12, 13, 14, 15, 18, 22].includes(size))).toEqual([]);
    });
  }
});

describe("shape: the radius of what it is (section 4)", () => {
  const RADII = [
    ["MercbotTimeline.css", ".mb-card", "12px"],
    ["MercbotTimeline.css", ".mb-bubble__picture", "8px"],
    ["MercbotTimeline.css", ".mb-bubble__chip", "8px"],
    ["MercbotTimelineCards.css", ".mb-secure-card", "12px"],
    ["MercbotTimelineCards.css", ".mb-files__card", "12px"],
    ["MercbotTimelineCards.css", ".mb-files__icon", "8px"],
    ["MercbotTimelineCards.css", ".mb-pictures__open", "12px"],
    ["MercbotTimelineCards.css", ".mb-chart__open", "12px"],
    ["MercbotTimelineCards.css", ".mb-connect__logo", "8px"],
    ["MercbotTimelineCards.css", ".mb-choice__badge", "8px"],
    ["MercbotChatPanel.css", ".mb-file-card", "12px"],
    ["MercbotChatPanel.css", ".mb-find", "8px"],
    ["MercbotChatPanel.css", ".mb-chat-banner", "12px"],
    ["MercbotChatPanel.css", ".mb-mic-error", "12px"],
    ["MercbotDiscussionCard.vue", ".mb-discussion", "12px"],
    ["MercbotRequestCard.vue", ".mb-request", "12px"],
    ["MercbotTodoCard.vue", ".mb-todos", "12px"],
    ["MercbotDraftCard.vue", ".mb-draft", "12px"],
    ["MercbotWorkingScreen.vue", ".mb-working-screen", "12px"],
    ["MercbotVoiceMemo.vue", ".mb-memo", "16px"],
    ["MercbotLiveView.vue", ".mb-live--mini", "12px"],
    ["MercbotChangeTemplateDialog.css", ".mb-ctemp__close", "8px"],
    ["MercbotKnowledgeSection.css", ".mb-kedit__close", "8px"],
    ["MercbotKnowledgeSection.css", ".mb-kedit__input", "8px"],
    ["MercbotPlanReview.vue", ".mb-plan__bot", "12px"],
    ["MercbotNewChat.vue", ".mb-new-chat__name", "8px"],
    ["MercbotDescribeBox.vue", ".mb-describe__box", "8px"],
    ["MercbotTemplateTag.vue", ".mb-ttag", "8px"],
    ["MercbotHomeSwitcher.vue", ".mb-home", "8px"],
    ["MercbotSidebar.vue", ".mb-bot", "8px"],
    ["MercbotSidebar.vue", ".mb-apps--square", "8px"],
    ["MercbotAppSwitcher.vue", ".mb-switcher__drop", "12px"],
    ["MercbotAboutDialog.vue", ".mb-about__icon", "12px"],
    ["MercbotLightbox.vue", ".mb-lightbox__figure img", "8px"],
    ["MercbotFileViewer.vue", ".mb-viewer__picture", "8px"]
  ];
  for (const [file, selector, radius] of RADII) {
    it(`${selector} has ${radius} corners`, () => {
      expect(rule(styles(file), selector)["border-radius"]).toBe(radius);
    });
  }
});

describe("depth: flat cards, two shadows (section 5)", () => {
  it("a card in the chat is flat, set apart by its border", () => {
    const card = rule(styles("MercbotTimeline.css"), ".mb-card");
    expect([card["box-shadow"], card.border]).toEqual([undefined, "1px solid rgb(var(--v-theme-outline-variant))"]);
  });
  it("the live view's bars float on the popover shadow", () => {
    const css = styles("MercbotLiveView.vue");
    expect(css.match(/box-shadow:[^;]*rgba/gu) || []).toEqual([]);
  });
  it("the file viewer's chosen Formatted or Source has no shadow of its own", () => {
    expect(styles("MercbotFileViewer.vue").match(/box-shadow:[^;]*rgba/gu) || []).toEqual([]);
  });
});

describe("components: the shared pill, switch and icon button (section 6)", () => {
  const COPIES = [
    ["MercbotTimeline.vue", ["mb-choice__done-button", "mb-connect__button"]],
    ["MercbotDiscussionCard.vue", ["mb-discussion__button"]],
    ["MercbotRequestCard.vue", ["mb-request__button"]],
    ["MercbotChatPanel.vue", ["mb-mic-error__dismiss"]],
    ["MercbotLiveView.vue", ["mb-live__button"]],
    ["MercbotVncScreen.vue", ["mb-vnc__retry"]],
    ["MercbotFileViewer.vue", ["mb-viewer__edit", "mb-viewer__download", "mb-viewer__button"]],
    ["MercbotKnowledgeSection.vue", ["mb-kedit__button"]],
    ["MercbotDescribeBox.vue", ["mb-describe__go"]],
    ["MercbotAddAccount.vue", ["mb-add-account__pill"]],
    ["MercbotAboutDialog.vue", ["mb-about__copy"]],
    ["MercbotPageView.vue", ["mb-page-view__share"]],
    ["MercbotChangeTemplateDialog.vue", ["mb-ctemp__button"]],
    ["MercbotInviteDialog.vue", ["mb-ctemp__button"]],
    ["MercbotNewChat.vue", ["mb-ctemp__button"]],
    ["MercbotPlanReview.vue", ["mb-ctemp__button"]],
    ["MercbotLightbox.vue", ["mb-lightbox__button"]],
    ["MercbotNewBotDialog.vue", ["mb-ctemp__button"]],
    ["MercbotNewHomeDialog.vue", ["mb-ctemp__button"]],
    ["MercbotTeamScreen.vue", ["mb-ctemp__button"]],
    ["MercbotAppPeople.vue", ["mb-people__pill"]]
  ];
  for (const [file, classes] of COPIES) {
    it(`${file} draws its buttons with the shared parts, no copies (${classes.join(", ")})`, () => {
      expect(classes.filter((name) => usesClass(template(file), name))).toEqual([]);
    });
  }
  it("no filled or tonal v-btn: the main action is the dark pill", () => {
    for (const file of ["MercbotChatPanel.vue", "MercbotVaultImport.vue"]) expect(template(file)).not.toMatch(/<v-btn[^>]*variant="(flat|tonal)"/u);
  });
  it("chat details' switches are Mercbot's switch, never Vuetify's", () => {
    expect(template("MercbotChatDetails.vue")).not.toContain("<v-switch");
    expect(template("MercbotChatDetails.vue")).toContain("<MercbotSwitch");
  });
  it("icon buttons take Vuetify's sizes, never a fixed one", () => {
    for (const file of ["MercbotChatPanel.vue", "MercbotChatDetails.vue", "MercbotTimeline.vue"]) {
      expect(template(file).match(/<v-btn[^>]*\bsize="\d+"/gu) || []).toEqual([]);
    }
  });
  it("Settings marks its open section as the sidebar marks the open chat", () => {
    expect(rule(styles("MercbotSettingsDialog.vue"), ".mb-settings__nav-row--selected").background).toBe("rgb(var(--v-theme-secondary-container))");
  });
  it("the file viewer's spinner takes the theme's colour, not a named one", () => {
    expect(template("MercbotFileViewer.vue")).not.toMatch(/color="white"/u);
  });
});

describe("states: what's coming has its shape (section 9)", () => {
  for (const file of ["MercbotKnowledgeSection.vue", "MercbotRoomsMemorySection.vue", "MercbotInternetToday.vue", "MercbotSettingsUsage.vue"]) {
    it(`${file} shows a skeleton while it loads`, () => {
      expect(template(file)).toContain("<v-skeleton-loader");
    });
  }
  // Blocked people shows only once read, in a home with someone to block (D-227): nothing while it loads, so a home of
  // one person never sees a section appear and go; never a plain "Loading…" row.
  it("MercbotBlockedPeople.vue draws nothing until its list is read, never a Loading… row", () => {
    const drawn = template("MercbotBlockedPeople.vue");
    expect(drawn).toContain('v-if="people && (others || people.length)"');
    expect(drawn).not.toContain("Loading…");
  });
});

describe("the composer floats on its own surface (sections 5 and 6; the person, 3 Dec 2026)", () => {
  // As the header's band (.mb-chat__fade) does at the top: the chat's background, solid from the panel's foot to the
  // one-line composer's middle (12px under it, the person's gap, and 28px half its 56px) and fading out above it, so
  // nothing shows under or beside its lower half, and clicks pass through to the timeline.
  it("sits 12px above the panel's foot, which the shell already keeps clear of a phone's home bar", () => {
    expect(rule(styles("MercbotChatPanel.css"), ".mb-chat__dock").bottom).toBe("12px");
    expect(rule(styles("MercbotChatPanel.css"), ".mb-chat__loading-composer").bottom).toBe("12px");
  });
  it("has a band behind it, solid to its middle and fading out above", () => {
    expect(template("MercbotChatPanel.vue")).toMatch(/class="mb-chat__fade mb-chat__fade--bottom"/u);
    expect(rule(styles("MercbotChatPanel.css"), ".mb-chat__fade--bottom")).toMatchObject({
      top: "auto",
      bottom: "0",
      height: "68px",
      background: "linear-gradient(to top, rgb(var(--v-theme-background)) 40px, rgba(var(--v-theme-background), 0))"
    });
    expect(rule(styles("MercbotChatPanel.css"), ".mb-chat__fade")["pointer-events"]).toBe("none");
  });
});

describe("a page open over the chat ends above the composer (the coordinator's 390px finding)", () => {
  it("sets its own foot above the dock rather than scrolling under it", () => {
    const page = template("MercbotPageView.vue");
    expect(page).toMatch(/class="mb-page-view"[^>]*:style="\{ bottom: `\$\{bottom \+ 20\}px` \}"/u);
    expect(page).not.toMatch(/paddingBottom/u);
  });
});

describe("the working line keeps to one line (section 2, Overflow)", () => {
  it("its words end in an ellipsis, never wrap", () => {
    expect(rule(styles("MercbotStatusLine.vue"), ".mb-status__text")).toMatchObject({ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" });
  });
});

describe("keyboard focus (section 10)", () => {
  const RINGED = [
    ["MercbotChatDetails.vue", ".mb-chat-details__edit:focus-visible"],
    ["MercbotChatDetails.vue", ".mb-chat-details__rename:focus-visible"],
    ["MercbotSettingsDialog.vue", ".mb-settings__help:focus-visible"],
    ["MercbotNewChat.vue", ".mb-new-chat__kind:focus-within"],
    ["MercbotNewChat.vue", ".mb-new-chat__name:focus-visible"],
    ["MercbotHomeName.vue", ".mb-home-name__input:focus-visible"],
    ["MercbotLiveView.vue", ".mb-live__restore:focus-visible"],
    ["MercbotLiveView.vue", ".mb-live__icon:focus-visible"],
    ["MercbotCallBar.vue", ".mb-call__button:focus-visible"],
    ["MercbotFileViewer.vue", ".mb-viewer__switch button:focus-visible"],
    ["MercbotFileViewer.vue", ".mb-viewer__tabs button:focus-visible"],
    ["MercbotKnowledgeSection.css", ".mb-kedit__close:focus-visible"],
    ["MercbotKnowledgeSection.css", ".mb-knowledge__link:focus-visible"],
    ["MercbotRoomsMemorySection.css", ".mb-memory__link:focus-visible"],
    ["MercbotRequestCard.vue", ".mb-request__more:focus-visible"],
    ["MercbotDraftCard.vue", ".mb-draft__fold:focus-visible"],
    ["MercbotDraftCard.vue", ".mb-draft__field:focus-visible"],
    ["MercbotVoiceMemo.vue", ".mb-memo__play:focus-visible"],
    ["MercbotGithubRepoPick.vue", ".mb-github-pick__choice:focus-visible"],
    ["MercbotGithubRepoPick.vue", ".mb-github-pick__input:focus-visible"],
    ["MercbotSecureForm.vue", ".mb-secure__field input:focus-visible"],
    ["MercbotSecureForm.vue", ".mb-secure__eye:focus-visible"],
    ["MercbotSettingsPermissions.vue", ".mb-perm__remove:focus-visible"],
    ["MercbotSettingsLink.vue", ".mb-link-set__field input:focus-visible"],
    ["MercbotAddAccount.vue", ".mb-add-account__input:focus-visible"],
    ["MercbotPlanReview.vue", ".mb-plan__change input:focus-visible"],
    ["MercbotPlanReview.vue", ".mb-plan__link:focus-visible"]
  ];
  for (const [file, selector] of RINGED) {
    it(`shows the secondary ring, 2px off: ${selector}`, () => {
      expect(rule(styles(file), selector)).toMatchObject(RING);
    });
  }
  // Inside a box that clips what passes its edge, the ring sits 2px in (section 10: "-2px only inside a tight list").
  it("shows the secondary ring, 2px in, on the working screen's label, which its card clips", () => {
    expect(rule(styles("MercbotWorkingScreen.vue"), ".mb-working-screen__label:focus-visible")).toMatchObject({ ...RING, "outline-offset": "-2px" });
  });
});

describe("less motion, when the person asks for it (section 8)", () => {
  it("a call's level bars and its connecting bar stand still", () => {
    const reduced = media(styles("MercbotCallBar.vue"), REDUCED);
    expect([rule(reduced, ".mb-call__level span").animation, rule(reduced, ".mb-call__progress span").animation]).toEqual(["none", "none"]);
  });
  it("a call's connecting bar moves by transform, not by its left edge", () => {
    expect(styles("MercbotCallBar.vue")).not.toMatch(/@keyframes mb-call-slide\s*\{[^}]*left/u);
  });
  it("the computer screen's waiting dots stand still", () => {
    expect(rule(media(styles("MercbotVncScreen.vue"), REDUCED), ".mb-vnc__dots span").animation).toBe("none");
  });
  it("a to-do list's chevron turns without moving", () => {
    expect(rule(media(styles("MercbotTodoCard.vue"), REDUCED), ".mb-todos__chevron").transition).toBe("none");
  });
});

describe("one phone breakpoint, 599px (section 7)", () => {
  for (const file of ["MercbotFileViewer.vue", "MercbotPageView.vue", "MercbotHomeName.vue"]) {
    it(`${file} breaks at 599px`, () => {
      expect(styles(file)).not.toMatch(/max-width:\s*600px\)/u);
    });
  }
});

// The UI pass's follow-ups (builder UF-B, 3 Dec 2026): the person's standing rule took each recommended answer.
describe("the UI pass's follow-ups", () => {
  it("no pill copy is left to draw: the frame's and Connect apps' people's styles are gone with their buttons", () => {
    expect(styles("MercbotChangeTemplateDialog.css")).not.toMatch(/\.mb-ctemp__button\b/u);
    expect(styles("MercbotCredentials.css")).not.toMatch(/\.mb-people__pill\b/u);
  });
  it("the dialog frame's foot ends its actions on the body's gutter (section 3, steps of 2px)", () => {
    expect(rule(styles("MercbotChangeTemplateDialog.css"), ".mb-ctemp__foot").padding).toBe("12px var(--mb-tbrowse-gutter)");
  });
  it("the composer keeps 16px corners once it grows past one line (section 6, Composer)", () => {
    expect(rule(styles("MercbotChatPanel.css"), ".mb-composer--stacked")["border-radius"]).toBe("16px");
  });
  it("keycaps keep 4px corners wherever they show (section 4)", () => {
    expect([
      rule(styles("MercbotShortcutsDialog.vue"), ".mb-shortcuts__keys kbd")["border-radius"],
      rule(styles("MercbotSidebarRow.vue"), ".mb-hint")["border-radius"],
      rule(styles("MercbotChatPanel.css"), ".mb-selection-pill kbd")["border-radius"],
      rule(styles("MercbotTooltip.vue"), ".mb-tooltip__key")["border-radius"]
    ]).toEqual(["4px", "4px", "4px", "4px"]);
  });
  it("the timeline's new divider is secondary text, not a link (section 1)", () => {
    const css = styles("MercbotTimeline.css");
    expect(rule(css, ".mb-timeline__new").color).toBe("rgb(var(--v-theme-on-surface-variant))");
    expect(rule(css, ".mb-timeline__new::before").background).toBe("rgb(var(--v-theme-outline-variant))");
  });
  it("a message's React, Reply and More are named by one tooltip the timeline shares, not one each (section 10)", () => {
    const timeline = template("MercbotTimeline.vue");
    expect(timeline.match(/<v-tooltip\b/gu) || []).toHaveLength(1);
    expect(timeline).not.toMatch(/<MercbotTooltip\b/u);
    expect(timeline).toMatch(/<v-tooltip\b[^>]*:target="actionTip\.target"/u);
  });
  it("a message's actions draw their icons at 18px (section 6, Icons)", () => {
    expect(rule(styles("MercbotTimeline.css"), ".mb-action :deep(.v-icon)")["font-size"]).toBe("18px");
  });
  it("About Mercbot and the install guide are in the shared dialog frame (section 6, Dialog)", () => {
    for (const file of ["MercbotAboutDialog.vue", "MercbotInstallGuide.vue"]) {
      expect([file, /<MercbotDialogFrame\b/u.test(template(file)), /<v-dialog\b/u.test(template(file))]).toEqual([file, true, false]);
    }
  });
  it("the install guide's Done is the dark pill (section 6, Pill button)", () => {
    expect(template("MercbotInstallGuide.vue")).toMatch(/<MercbotPill tone="dark"[^>]*>\s*Done/u);
  });
});
