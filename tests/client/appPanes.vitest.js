import { effectScope, ref } from "vue";
import { describe, expect, it } from "vitest";
import { textOnly } from "../../src/components/apps/appPanes.js";
import { useAppPanes } from "../../src/components/apps/useAppPanes.js";

// An app frame's panes (appPanes.js, useAppPanes.js, D-170), at the cheapest level: a screen of words alone reads at a
// comfortable measure, any other fills its pane; and the list pane's FAB floats at that pane's own foot, on its right,
// placed from the window's right edge past the detail beside it and a rail's 80px.

/** Parts as a screen's content holds them. */
const parts = (...nodes) => nodes.map((node, index) => ({ node, path: `content/${index}` }));

describe("a screen of words alone", () => {
  it("is text, chips, fields and spacers, in rows and grids too", () => {
    expect(textOnly(parts({ type: "text" }, { type: "row", content: [{ type: "field" }, { type: "chip" }] }, { type: "grid", content: [{ type: "spacer" }] }))).toBe(true);
  });

  it("is no longer one once a list is among them", () => {
    expect(textOnly(parts({ type: "text" }, { type: "row", content: [{ type: "list" }] }))).toBe(false);
  });

  it("is never a screen with no parts", () => {
    expect(textOnly([])).toBe(false);
  });
});

/** An app's panes in a window `displayWidth` wide, its area `areaWidth`, with `navKind`, on a screen of `content`. */
function panes({ displayWidth = 1280, areaWidth = 1280, navKind = null, content = [] } = {}) {
  const scope = effectScope();
  const frame = scope.run(() => useAppPanes({
    definition: ref({ home: "a", screens: { a: { content } } }),
    runtime: ref({ screenKey: "a", screen: { content }, evaluate: (setting) => setting }),
    shownParams: ref({}),
    areaWidth: ref(areaWidth),
    displayWidth: ref(displayWidth),
    navKind: ref(navKind),
    trail: ref([]),
    scope,
    create: () => null
  }));
  return { frame, stop: () => scope.stop() };
}

describe("a frame's screen", () => {
  it("reads at the reading measure when it is words alone", () => {
    const { frame, stop } = panes({ content: [{ type: "text", value: "Hello" }] });
    expect(frame.reading.value).toBe(true);
    stop();
  });

  it("fills its pane when it holds any other part", () => {
    const { frame, stop } = panes({ content: [{ type: "text", value: "Hello" }, { type: "list" }] });
    expect(frame.reading.value).toBe(false);
    stop();
  });
});

describe("the list pane's FAB", () => {
  it("sits the detail's width from the window's right edge: the window less the 320px list", () => {
    const { frame, stop } = panes({ displayWidth: 1000, areaWidth: 1000 });
    expect(frame.paneFabRight.value).toBe(1000 - 320);
    stop();
  });

  it("allows 80px for the rail", () => {
    const { frame, stop } = panes({ displayWidth: 1000, areaWidth: 1000, navKind: "rail" });
    expect(frame.paneFabRight.value).toBe(1000 - 80 - 320);
    stop();
  });

  it("allows the 400px list of a large window", () => {
    const { frame, stop } = panes({ displayWidth: 1400, areaWidth: 1400, navKind: "rail" });
    expect(frame.paneFabRight.value).toBe(1400 - 80 - 400);
    stop();
  });
});
