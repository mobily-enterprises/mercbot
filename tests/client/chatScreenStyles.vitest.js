import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { media, rule, stylesOf } from "./componentStyles.js";
import { attributes, rendered } from "./ssrRendered.js";

// What the chat's screens, its cards, chat details, Settings and their dialogs promise by docs/ui-style.md, read from the
// components themselves, as the client tests draw no styles: sizes on the type scale and weights of 400 and 600
// (section 2), the radius of what a thing is (section 4), two shadows only (section 5), the shared pill, switch and
// skeleton rather than look-alikes (sections 6 and 9), the secondary focus ring (section 10), less motion when asked
// (section 8) and the one phone breakpoint (section 7).
const source = (file) => readFileSync(new URL(`../../src/components/mercbot/${file}`, import.meta.url), "utf8");
const template = (file) => /<template>([\s\S]*)<\/template>/u.exec(source(file))?.[1] || "";
/** Whether a template uses `name` as a class of its own (not as the start of a longer one). */
const usesClass = (html, name) => new RegExp(`[\\s"']${name}(?![\\w-])`, "u").test(html);
const RING = { outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" };
const REDUCED = "(prefers-reduced-motion: reduce)";

// The sections drawn in their loading state below: their reads are stand-ins held open, so each shows what it shows
// while it waits; the spending report and the month's table are stand-ins of their own.
const held = vi.hoisted(() => () => new Promise(() => {}));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { knowledge: held, roomsMemory: held, commonKnowledgeCount: held } }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({ ...(await importOriginal()), internetApi: { today: held } }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, accountApi: { ...real.accountApi, usage: held } };
});
vi.mock("../../src/components/mercbot/MercbotSpendingReport.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/account/settings/AccountSettingsUsageSection.vue", () => ({ default: { render: () => null } }));
const LOADING = {
  "MercbotKnowledgeSection.vue": (await import("../../src/components/mercbot/MercbotKnowledgeSection.vue")).default,
  "MercbotRoomsMemorySection.vue": (await import("../../src/components/mercbot/MercbotRoomsMemorySection.vue")).default,
  "MercbotInternetToday.vue": (await import("../../src/components/mercbot/MercbotInternetToday.vue")).default,
  "MercbotSettingsUsage.vue": (await import("../../src/components/mercbot/MercbotSettingsUsage.vue")).default
};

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
      expect(stylesOf(file).match(/font-weight:\s*(500|700)\b/gu) || []).toEqual([]);
    });
    it(`${file} sizes its text on the scale`, () => {
      const sizes = [...stylesOf(file).matchAll(/font-size:\s*([\d.]+)px/gu)].map(([, size]) => Number(size));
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
    ["MercbotPlanReview.vue", ".mb-plan__bot", "12px"],
    ["MercbotTemplateTag.vue", ".mb-ttag", "8px"],
    ["MercbotHomeSwitcher.vue", ".mb-home", "8px"],
    ["MercbotSidebar.vue", ".mb-bot", "8px"],
    ["MercbotAppSwitcher.vue", ".mb-switcher__drop", "12px"],
    ["MercbotAboutDialog.vue", ".mb-about__icon", "12px"],
    ["MercbotLightbox.vue", ".mb-lightbox__figure img", "8px"],
    ["MercbotFileViewer.vue", ".mb-viewer__picture", "8px"]
  ];
  for (const [file, selector, radius] of RADII) {
    it(`${selector} has ${radius} corners`, () => {
      expect(rule(stylesOf(file), selector)["border-radius"]).toBe(radius);
    });
  }
});

describe("depth: flat cards, two shadows (section 5)", () => {
  it("a card in the chat is flat, set apart by its border", () => {
    const card = rule(stylesOf("MercbotTimeline.css"), ".mb-card");
    expect([card["box-shadow"], card.border]).toEqual([undefined, "1px solid rgb(var(--v-theme-outline-variant))"]);
  });
  it("the live view's bars float on the popover shadow", () => {
    const css = stylesOf("MercbotLiveView.vue");
    expect([rule(css, ".mb-live__control")["box-shadow"], [...new Set(css.match(/box-shadow:[^;]*/gu))]])
      .toEqual(["var(--mb-shadow-popover)", ["box-shadow: var(--mb-shadow-popover)"]]);
  });
  it("the file viewer's chosen Formatted or Source has no shadow of its own", () => {
    expect(stylesOf("MercbotFileViewer.vue").match(/box-shadow:[^;]*rgba/gu) || []).toEqual([]);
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
    expect(rule(stylesOf("MercbotSettingsDialog.vue"), ".mb-settings__nav-row--selected").background).toBe("rgb(var(--v-theme-secondary-container))");
  });
  it("Settings' sections grow to hold a name on two lines, never a fixed height it spills out of", () => {
    const row = rule(stylesOf("MercbotSettingsDialog.vue"), ".mb-settings__nav-row");
    expect([row.height, row["min-height"]]).toEqual([undefined, "32px"]);
  });
  it("Settings' title row keeps clear of Close, so New item never sits under it", () => {
    const styles = stylesOf("MercbotSettingsDialog.vue");
    // Its right padding, 64px, is Close's 14px from the edge, Vuetify's small icon button (40px) and 10px between them.
    expect([rule(styles, ".mb-settings__head").padding, rule(styles, ".mb-settings__close").right]).toEqual(["32px 64px 18px 40px", "14px"]);
  });
  it("a chat's Vault card sits on surface, as its secure form card does", () => {
    expect(rule(stylesOf("MercbotVaultCard.vue"), ".mb-vault-card").background).toBe("rgb(var(--v-theme-surface))");
  });
  it("the Vault's buttons draw 16px icons (section 6: 16 to 18px in buttons, 16px in a pill)", () => {
    for (const file of ["MercbotVaultShown.vue", "MercbotVaultItemDialog.vue"]) {
      const inButtons = [...template(file).matchAll(/<(?:button|MercbotPill)\b[^>]*>[\s\S]*?<\/(?:button|MercbotPill)>/gu)].map(([button]) => button);
      expect([file, inButtons.flatMap((button) => [...button.matchAll(/<v-icon[^>]*size="(\d+)"/gu)].map(([, size]) => size)).filter((size) => size !== "16")]).toEqual([file, []]);
    }
  });
  it("the file viewer's spinner takes the theme's colour, not a named one", () => {
    expect(template("MercbotFileViewer.vue")).not.toMatch(/color="white"/u);
  });
});

describe("states: what's coming has its shape (section 9)", () => {
  const CHEF = { id: "7", name: "Chef" };
  const INTERNET = "Internet today What your bots' commands on their computers downloaded and uploaded today, of the most this home's may in a day.";
  const COUNTED = "How spending is counted Spending is what your own keys' work costs at the AI providers, as each provider reports it; " +
    "a use whose cost its provider didn't report is shown as unknown, never as $0. The time chats' computers are awake and bots' " +
    "commands run is counted as use, with no cost. Days and months are UTC's.";
  // A section's read starts as it sets up (its watch, immediate), or as it mounts, which a server render doesn't do.
  const BY_WATCH = () => {};
  const ON_MOUNTED = (setup) => {
    setup.load();
  };
  // Each section as it first draws, its read started and not answered: what says it's loading (aria-busy), by its
  // label, and whether that is, or holds, the skeleton; and its words.
  const WAITING = [
    ["MercbotKnowledgeSection.vue", { bot: CHEF, tab: "details" }, BY_WATCH, "Loading knowledge", "Knowledge"],
    ["MercbotRoomsMemorySection.vue", { bot: CHEF, tab: "details" }, BY_WATCH, "Loading rooms memory", "Rooms memory"],
    ["MercbotInternetToday.vue", {}, ON_MOUNTED, "Loading today's internet use", INTERNET],
    ["MercbotSettingsUsage.vue", {}, ON_MOUNTED, "Loading this month's use", `This month ${INTERNET} ${COUNTED}`]
  ];
  for (const [file, props, start, label, words] of WAITING) {
    it(`${file} shows a skeleton while it loads`, async () => {
      const { html, text } = await rendered(LOADING[file], props, start);
      // The element said to be loading, by its label, and the one inside it: the skeleton is one of them.
      const tags = [...html.matchAll(/<[\w-]+(?:\s[^>]*)?>/gu)].map(([tag]) => attributes(tag));
      const at = tags.findIndex((tag) => tag["aria-busy"] === "true" && tag["aria-label"] === label);
      const skeleton = at >= 0 && tags.slice(at, at + 2).some((tag) => String(tag.class).split(" ").includes("v-skeleton-loader"));
      expect([skeleton, text]).toEqual([true, words]);
    });
  }
  // Blocked people draws nothing while it loads (D-227): rendered in blockedPeople.vitest.js.
});

describe("the composer floats on its own surface (sections 5 and 6; the person, 3 Dec 2026)", () => {
  // As the header's band (.mb-chat__fade) does at the top: the chat's background, solid from the panel's foot to the
  // one-line composer's middle (12px under it, the person's gap, and 28px half its 56px) and fading out above it, so
  // nothing shows under or beside its lower half, and clicks pass through to the timeline.
  it("sits 12px above the panel's foot, which the shell already keeps clear of a phone's home bar", () => {
    expect(rule(stylesOf("MercbotChatPanel.css"), ".mb-chat__dock").bottom).toBe("12px");
    expect(rule(stylesOf("MercbotChatPanel.css"), ".mb-chat__loading-composer").bottom).toBe("12px");
  });
  it("never hides what has the focus: the chat scrolls a focused message or card clear of the bands, the box and the apps' row", () => {
    expect(template("MercbotChatPanel.vue")).toMatch(/'--mb-chat-dock': `\$\{dockHeight\}px`/u);
    expect(rule(stylesOf("MercbotChatPanel.css"), ".mb-chat__scroller")).toMatchObject({
      "scroll-padding-top": "64px",
      "scroll-padding-bottom": "calc(var(--mb-chat-dock, 96px) + 24px + var(--mb-bubbles-row, 0px))"
    });
  });
  it("has a band behind it, solid to its middle and fading out above", () => {
    expect(template("MercbotChatPanel.vue")).toMatch(/class="mb-chat__fade mb-chat__fade--bottom"/u);
    expect(rule(stylesOf("MercbotChatPanel.css"), ".mb-chat__fade--bottom")).toMatchObject({
      top: "auto",
      bottom: "0",
      height: "68px",
      background: "linear-gradient(to top, rgb(var(--v-theme-background)) 40px, rgba(var(--v-theme-background), 0))"
    });
    expect(rule(stylesOf("MercbotChatPanel.css"), ".mb-chat__fade")["pointer-events"]).toBe("none");
  });
});

describe("a page open over the chat ends above the composer (the coordinator's 390px finding)", () => {
  it("sets its own foot above the dock rather than scrolling under it", () => {
    const page = template("MercbotPageView.vue");
    // On amazing mode's stage (plan item 22) the composer isn't under it: it ends at the stage's foot.
    expect(page).toMatch(/class="mb-page-view"[^>]*:style="\{ bottom: staged \? 0 : `\$\{bottom \+ 20\}px` \}"/u);
    expect(page).not.toMatch(/paddingBottom/u);
  });
});

describe("the working line keeps to one line (section 2, Overflow)", () => {
  it("its words end in an ellipsis, never wrap", () => {
    expect(rule(stylesOf("MercbotStatusLine.vue"), ".mb-status__text")).toMatchObject({ overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" });
  });
});

describe("keyboard focus (section 10)", () => {
  const RINGED = [
    ["MercbotChatDetails.vue", ".mb-chat-details__edit:focus-visible"],
    ["MercbotSettingsDialog.vue", ".mb-settings__help:focus-visible"],
    ["MercbotNewChat.vue", ".mb-new-chat__kind:focus-within"],
    ["MercbotLiveView.vue", ".mb-live__restore:focus-visible"],
    ["MercbotLiveView.vue", ".mb-live__icon:focus-visible"],
    ["MercbotCallBar.vue", ".mb-call__button:focus-visible"],
    ["MercbotFileViewer.vue", ".mb-viewer__switch button:focus-visible"],
    ["MercbotFileViewer.vue", ".mb-viewer__tabs button:focus-visible"],
    ["MercbotChangeTemplateDialog.css", ".mb-ctemp__close:focus-visible"],
    ["MercbotKnowledgeSection.css", ".mb-knowledge__link:focus-visible"],
    ["MercbotRoomsMemorySection.css", ".mb-memory__link:focus-visible"],
    ["MercbotRequestCard.vue", ".mb-request__more:focus-visible"],
    ["MercbotDraftCard.vue", ".mb-draft__fold:focus-visible"],
    ["MercbotVoiceMemo.vue", ".mb-memo__play:focus-visible"],
    ["MercbotGithubRepoPick.vue", ".mb-github-pick__choice:focus-visible"],
    ["MercbotSettingsPermissions.vue", ".mb-perm__remove:focus-visible"],
    ["MercbotPlanReview.vue", ".mb-plan__link:focus-visible"],
    ["MercbotRoomCall.vue", ".mb-room-call__go:focus-visible"],
    ["MercbotRoomCall.vue", ".mb-room-call__close:focus-visible"],
    ["MercbotRoomCall.vue", ".mb-room-call__pill:focus-visible"]
  ];
  for (const [file, selector] of RINGED) {
    it(`shows the secondary ring, 2px off: ${selector}`, () => {
      expect(rule(stylesOf(file), selector)).toMatchObject(RING);
    });
  }
  // Inside a box that clips what passes its edge, the ring sits 2px in (section 10: "-2px only inside a tight list").
  it("shows the secondary ring, 2px in, on the working screen's label, which its card clips", () => {
    expect(rule(stylesOf("MercbotWorkingScreen.vue"), ".mb-working-screen__label:focus-visible")).toMatchObject({ ...RING, "outline-offset": "-2px" });
  });
});

// Quality pass: the shared dialog frame's close (the knowledge editor's among them), drawn 24px on a desktop, takes a
// 48px touch centred on it.
describe("the dialog frame's close", () => {
  it("takes a 48px target round its 24px icon button", () => {
    const css = stylesOf("MercbotChangeTemplateDialog.css");
    const target = rule(css, ".mb-ctemp__close::before");
    expect([rule(css, ".mb-ctemp__close").position, target.width, target.height, target.transform])
      .toEqual(["relative", "48px", "48px", "translate(-50%, -50%)"]);
  });
});

describe("less motion, when the person asks for it (section 8)", () => {
  it("a call's level bars and its connecting bar stand still", () => {
    const reduced = media(stylesOf("MercbotCallBar.vue"), REDUCED);
    expect([rule(reduced, ".mb-call__level span").animation, rule(reduced, ".mb-call__progress span").animation]).toEqual(["none", "none"]);
  });
  it("a call's connecting bar moves by transform, not by its left edge", () => {
    expect(stylesOf("MercbotCallBar.vue")).not.toMatch(/@keyframes mb-call-slide\s*\{[^}]*left/u);
  });
  it("the composer's mic, filled while it listens, stops pulsing", () => {
    expect(rule(media(stylesOf("MercbotChatPanel.css"), REDUCED), ".mb-composer__pulse--on::before").animation).toBe("none");
  });
  it("the computer screen's start indicator stands still", () => {
    expect(rule(media(stylesOf("MercbotVncScreen.vue"), REDUCED), ".mb-vnc__progress-bar").animation).toBe("none");
  });
  it("a to-do list's chevron turns without moving", () => {
    expect(rule(media(stylesOf("MercbotTodoCard.vue"), REDUCED), ".mb-todos__chevron").transition).toBe("none");
  });
});

describe("one phone breakpoint, 599px (section 7)", () => {
  for (const file of ["MercbotFileViewer.vue", "MercbotPageView.vue", "MercbotHomeName.vue"]) {
    it(`${file} breaks at 599px`, () => {
      const widths = [...stylesOf(file).matchAll(/@media\s*([^{]*width[^{]*?)\s*\{/gu)].map(([, query]) => query);
      expect(widths).toEqual(["(max-width: 599px)"]);
    });
  }
});

// The UI pass's follow-ups (builder UF-B, 3 Dec 2026): the person's standing rule took each recommended answer.
describe("the UI pass's follow-ups", () => {
  it("the dialog frame's foot ends its actions on the body's gutter (section 3, steps of 2px)", () => {
    expect(rule(stylesOf("MercbotChangeTemplateDialog.css"), ".mb-ctemp__foot").padding).toBe("12px var(--mb-tbrowse-gutter)");
  });
  it("the composer keeps 16px corners once it grows past one line (section 6, Composer)", () => {
    expect(rule(stylesOf("MercbotChatPanel.css"), ".mb-composer--stacked")["border-radius"]).toBe("16px");
  });
  it("keycaps keep 4px corners wherever they show (section 4)", () => {
    expect([
      rule(stylesOf("MercbotShortcutsDialog.vue"), ".mb-shortcuts__keys kbd")["border-radius"],
      rule(stylesOf("MercbotSidebarRow.vue"), ".mb-hint")["border-radius"],
      rule(stylesOf("MercbotChatPanel.css"), ".mb-selection-pill kbd")["border-radius"],
      rule(stylesOf("MercbotTooltip.vue"), ".mb-tooltip__key")["border-radius"]
    ]).toEqual(["4px", "4px", "4px", "4px"]);
  });
  it("the timeline's new divider is secondary text, not a link (section 1)", () => {
    const css = stylesOf("MercbotTimeline.css");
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
    expect(rule(stylesOf("MercbotTimeline.css"), ".mb-action :deep(.v-icon)")["font-size"]).toBe("18px");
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
