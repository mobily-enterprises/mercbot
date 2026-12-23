import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { rule as ruleIn, stylesOf } from "./componentStyles.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A text part's sizes as Material 3's type scale draws them (AppNode.vue): "small" is body-small, 12/16 in the muted
// on-surface-variant, for a stat's label or a caption; a section's title is a real heading (h2) for screen readers,
// looking as it did; and a title's icon sits plainly beside its words in the primary colour, never on a tinted tile.
const runtime = { dialogs: reactive({}), loading: new Set(), evaluate: (setting) => setting };
const draw = async (node) => (await renderedWithPresses(AppNode, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } })).html;
const css = stylesOf("components/apps/AppNode.vue");
const rule = (selector) => ruleIn(css, selector);

describe("a text part's sizes", () => {
  it("draws small as Material 3's body-small, 12/16 in on-surface-variant", async () => {
    expect(await draw({ type: "text", value: "30% left", size: "small" })).toContain('<span class="app-text--small">30% left</span>');
    expect(rule(".app-text--small")).toEqual({ "font-size": "12px", "line-height": "16px", color: "rgb(var(--v-theme-on-surface-variant))" });
  });

  it("draws a section's title as an h2 with no margin of its own", async () => {
    expect(await draw({ type: "text", value: "Coming up", size: "title" })).toContain('<h2 class="app-text--title">Coming up</h2>');
    expect(rule(".app-text--title")).toMatchObject({ "font-size": "16px", "line-height": "24px", "font-weight": "600", margin: "0" });
  });

  it("draws a title's icon plainly beside it at 24px in primary, with no tile", async () => {
    const html = await draw({ type: "text", value: "Coming up", size: "title", icon: "calendar" });
    expect(html).toContain('<h2 class="app-heading app-text--title"');
    expect(html).not.toContain("app-heading__tile");
    expect(html).toMatch(/class="[^"]*app-heading__icon[^"]*" style="font-size:24px;/u);
    expect(rule(".app-heading__icon")).toEqual({ color: "rgb(var(--v-theme-primary))" });
  });

  it("keeps body text a plain span", async () => {
    expect(await draw({ type: "text", value: "Notes" })).toContain('<span class="app-text--body mb-text-14">Notes</span>');
  });
});
