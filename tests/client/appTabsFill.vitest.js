import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { renderedWithPresses } from "./ssrPresses.js";

// A screen's tabs on a phone (AppNode.vue) are Material 3's fixed tabs: four or fewer share the window's width
// equally; more, or on a wider window, they sit from the start at their own widths.
const tabs = (count) => ({ type: "tabs", tabs: Array.from({ length: count }, (_, index) => ({ title: `Tab ${index + 1}`, content: [] })) });
const runtime = () => ({ dialogs: reactive({}), loading: new Set(), evaluate: (setting) => setting });
const draw = async (count, clientWidth) => (await renderedWithPresses(AppNode, { node: tabs(count), path: "content/0" }, { clientWidth, provide: { [APP_SCREEN_KEY]: runtime() } })).html;
const grows = (html) => /class="[^"]*\bv-tabs--grow\b/u.test(html);

describe("a screen's tabs", () => {
  it("fill a phone's width when there are four", async () => {
    expect(grows(await draw(4, 390))).toBe(true);
  });
  it("sit at their own widths on a phone when there are five", async () => {
    expect(grows(await draw(5, 390))).toBe(false);
  });
  it("sit at their own widths on a wider window", async () => {
    expect(grows(await draw(2, 1280))).toBe(false);
  });
});
