import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stylesOf } from "./componentStyles.js";

// What BotApp Center, My data's tables, App details and their dialogs (src/components/apps, the parts drawn in Mercbot's
// own look rather than an app's) promise by docs/ui-style.md, read from the components themselves, as the client tests
// draw no styles: weights of 400 and 600 (section 2), borders in outline-variant (section 1), filled buttons as the shared
// pill and dialogs in the shared frame (section 6), the shared switch (section 6), no Material elevation (section 5) and
// the one phone breakpoint (section 7).
const DIR = new URL("../../src/components/apps/", import.meta.url);
const source = (file) => readFileSync(new URL(file, DIR), "utf8");
const template = (file) => /<template>([\s\S]*)<\/template>/u.exec(source(file))?.[1] || "";
const styles = (file) => stylesOf(`components/apps/${file}`);
const VUE = readdirSync(DIR).filter((name) => name.endsWith(".vue"));

// Drawn in Mercbot's look: the apps area around an app (BotApp Center and its tabs, My data's table, App details and the
// dialogs these open) and the chat's cards about apps. An app's own screens are Material 3 in its own theme (section 6).
const CHROME = ["AppsHome.vue", "AppsTable.vue", "AppsTemplates.vue", "AppsLook.vue", "AppsScripts.vue", "AppsActivity.vue", "AppDetailsPanel.vue",
  "AppLogic.vue", "AppRenameDialog.vue", "AppUpdateDialog.vue", "AppIconPicker.vue", "RecordDialog.vue", "FieldRemoval.vue", "ViewActions.vue",
  "MercbotAppsSection.vue"];
/** A template less what it draws in an app's own look: Look's preview of an app, in AppTheme. */
const chrome = (file) => template(file).replace(/<AppTheme\b[\s\S]*?<\/AppTheme>/gu, "");

describe("the apps area in Mercbot's look", () => {
  it("writes weights of 400 and 600 only, never Vuetify's medium (500) or 700", () => {
    const off = VUE.flatMap((file) => [
      ...(/font-weight-(medium|bold)/u.test(template(file)) ? [`${file} template`] : []),
      ...[...styles(file).matchAll(/font-weight:\s*(\d+)/gu)].filter(([, weight]) => !["400", "600"].includes(weight)).map(([, weight]) => `${file} ${weight}`)
    ]);
    expect(off).toEqual([]);
  });

  it("draws its borders in outline-variant, not Vuetify's border colour", () => {
    expect(VUE.filter((file) => styles(file).includes("--v-border-color"))).toEqual([]);
  });

  it("has no flat, tonal or elevated button: a filled one is the shared pill", () => {
    const off = CHROME.flatMap((file) => [...chrome(file).matchAll(/<v-btn\b[^>]*>/gu)]
      .filter(([tag]) => /variant="(flat|tonal|elevated)"|:variant="[^"]*'(flat|tonal|elevated)'/u.test(tag)).map(() => file));
    expect(off).toEqual([]);
  });

  it("builds no dialog of its own from a card: it is the shared frame or the shared confirmation", () => {
    const off = CHROME.filter((file) => /<v-dialog\b(?:[^>]|=>)*>\s*<v-card\b/u.test(template(file)));
    expect(off).toEqual([]);
  });

  it("turns a setting on and off with the shared switch, never Vuetify's", () => {
    expect(CHROME.filter((file) => template(file).includes("<v-switch"))).toEqual([]);
  });

  it("writes the one phone breakpoint as the guide writes it, (max-width: 599px), and no width of its own", () => {
    const off = VUE.flatMap((file) => [...styles(file).matchAll(/@media\s*\(\s*(max|min)-width:\s*(\d+)px\s*\)/gu)]
      .filter(([, side, width]) => !(side === "max" && width === "599")).map(([query]) => `${file} ${query}`));
    expect(off).toEqual([]);
  });
});

// The platform's own words over or around an app's screens (D-168): its notices over the app (a copy's update, AI to
// switch on, the draft's banner) are Mercbot's, so their filled button is the shared pill, while an app's own parts keep
// Material 3's (docs/ui-style.md, section 6, "App area (UI pass)"); a screen that couldn't open says so in a v-alert, and
// the app's chat loads in its shape (section 9).
describe("the platform over an app", () => {
  const filledButtons = (file) => [...template(file).matchAll(/<v-btn\b[^>]*>/gu)].filter(([tag]) => /variant="(flat|tonal|elevated)"/u.test(tag)).length;

  it("gives its notices over an app the shared pill, never a flat button", () => {
    expect(["AppCopyUpdate.vue", "AppNeedsAi.vue", "AppFrame.vue"].map((file) => [file, filledButtons(file), template(file).includes("<MercbotPill")])).toEqual([
      ["AppCopyUpdate.vue", 0, true],
      ["AppNeedsAi.vue", 0, true],
      ["AppFrame.vue", 0, true]
    ]);
  });

  it("draws the chat's cards about apps' secondary words in on-surface-variant, never faded by opacity", () => {
    const cards = ["MercbotViewCard.vue", "MercbotAppDraftCard.vue", "MercbotFieldRemovalCard.vue"];
    expect([cards.filter((file) => /opacity:/u.test(styles(file))), /\.mb-view-card__summary\s*\{[^}]*color:\s*rgb\(var\(--v-theme-on-surface-variant\)\)/u.test(styles("MercbotViewCard.vue"))]).toEqual([[], true]);
  });

  it("says why an app or a view couldn't open in a v-alert, never a bare card", () => {
    const frame = template("AppFrame.vue");
    expect([/<v-card\b[^>]*data-testid="app-frame-problem"/u.test(frame), /<v-alert\b[^>]*data-testid="app-frame-problem"/u.test(frame), /<v-card\b[^>]*>\s*That screen doesn't exist/u.test(frame), /<v-card\b[^>]*>\{\{ problem \}\}/u.test(template("AppViewPart.vue"))]).toEqual([false, true, false, false]);
  });

  it("loads the app's chat in its shape, a skeleton, never a spinner", () => {
    expect([template("AppBotChat.vue").includes("v-progress-circular"), template("AppBotChat.vue").includes("v-skeleton-loader")]).toEqual([false, true]);
  });
});

// A destination's label may be twelve characters (screenShape.js DESTINATION_LABEL_MAX): the rail, 80px wide, gives
// it a second line, hyphenated, before an ellipsis, so "Applications" or "Sign-in page" reads whole (UI pass, the
// templates' review: "Applicatio…"); the bar's 80px height keeps one line.
describe("the navigation rail's labels", () => {
  it("take two lines in the rail, hyphenated, before an ellipsis", () => {
    const rail = /\.app-nav-rail :deep\(\.app-nav-destination__label\)\s*\{([^}]*)\}/u.exec(styles("AppNavigation.vue"))?.[1] || "";
    expect(["-webkit-line-clamp: 2", "white-space: normal", "hyphens: auto"].map((rule) => rail.includes(rule))).toEqual([true, true, true]);
  });
});

// A table at 390 (a record's lines: Date, Category, What, Amount, Edit, Remove) wrapped its cells word by word, "Nov /
// 24, / 2026", and its row actions ran off the screen (UI pass, the templates' review): in a compact window its cells
// keep their words on one line, the table scrolls sideways in its own box, and its actions stay pinned at its end.
describe("a table in a compact window", () => {
  it("keeps each cell on one line and its row actions pinned at its end", () => {
    const block = [...styles("AppNode.vue").matchAll(/@media \(max-width: 599px\)\s*\{([\s\S]*?)\n\}/gu)].map(([, inside]) => inside).find((inside) => inside.includes(".app-table")) || "";
    expect([/\.app-table td,\s*\.app-table th\s*\{[^}]*white-space: nowrap/u.test(block), /\.app-table \.app-actions-cell[^{]*\{[^}]*position: sticky[^}]*right: 0/u.test(block)]).toEqual([true, true]);
    expect(/<td v-if="rowButtons" class="[^"]*app-actions-cell/u.test(template("AppNode.vue"))).toBe(true);
  });
});
