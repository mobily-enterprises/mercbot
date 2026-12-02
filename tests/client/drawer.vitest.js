import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import MercbotDrawer from "../../src/components/mercbot/MercbotDrawer.vue";
import { scrollsSideways, swipeCloses, swipeOpens } from "../../src/components/mercbot/drawerSwipe.js";

// The phone's chat drawer (MercbotDrawer.vue): a swipe toward its edge closes it past a third of its width or as a quick
// flick, anything less springs back; on a phone it has a backdrop and its own sliding panel, elsewhere the list in its
// place. Both hold the list in the same element, so a window crossing the phone's width keeps it mounted, with whatever
// it has open (tests/e2e/new-home.spec.ts resizes to a phone with New home open).
describe("swiping the chat drawer", () => {
  it("closes past a third of its width, or with a quick flick", () => {
    expect(swipeCloses({ dragged: -110, width: 300, ms: 900 })).toBe(true);
    expect(swipeCloses({ dragged: -60, width: 300, ms: 80 })).toBe(true);
  });

  it("springs back from a short or slow pull, a wobble, or a pull the other way", () => {
    expect(swipeCloses({ dragged: -90, width: 300, ms: 900 })).toBe(false);
    expect(swipeCloses({ dragged: -20, width: 300, ms: 10 })).toBe(false);
    expect(swipeCloses({ dragged: 0, width: 300, ms: 100 })).toBe(false);
    expect(swipeCloses({ dragged: 40, width: 300, ms: 50 })).toBe(false);
  });
});

describe("swiping the chat drawer open (D-207)", () => {
  it("opens with a swipe toward the right past a third of the screen, or a quick flick; not with a short one or one to the left", () => {
    expect([
      swipeOpens({ dragged: 140, width: 390, ms: 900 }),
      swipeOpens({ dragged: 60, width: 390, ms: 80 }),
      swipeOpens({ dragged: 90, width: 390, ms: 900 }),
      swipeOpens({ dragged: -200, width: 390, ms: 100 })
    ]).toEqual([true, true, false, false]);
  });

  it("leaves a swipe that starts on something scrolling sideways to that scroll", () => {
    const stop = { parentElement: null, scrollWidth: 390, clientWidth: 390 };
    const chips = { parentElement: stop, scrollWidth: 800, clientWidth: 390, overflowX: "auto" };
    const wideText = { parentElement: stop, scrollWidth: 800, clientWidth: 390, overflowX: "visible" };
    const chip = { parentElement: chips, scrollWidth: 80, clientWidth: 80 };
    const styleOf = (element) => ({ overflowX: element.overflowX || "visible" });
    expect([scrollsSideways(chip, stop, styleOf), scrollsSideways(wideText, stop, styleOf), scrollsSideways(stop, stop, styleOf)]).toEqual([true, false, false]);
  });
});

/** The drawer around a stand-in list, as the page renders it. */
const render = async (props) => (await renderToString(createSSRApp({ render: () => h(MercbotDrawer, props, () => h("nav", "Chats")) })))
  .replaceAll(/<!--[^>]*-->/gu, "");

describe("the chat drawer", () => {
  it("on a phone, open: the list in its panel over a backdrop", async () => {
    const html = await render({ phone: true, open: true });
    expect(html).toContain("mb-drawer__scrim");
    expect(html).toMatch(/class="mb-drawer"[^>]*><nav>Chats<\/nav>/u);
  });

  it("on a phone, closed: no backdrop, and the panel hidden", async () => {
    const html = await render({ phone: true, open: false });
    expect(html).not.toContain("mb-drawer__scrim");
    expect(html).toMatch(/class="mb-drawer"[^>]*style="[^"]*display:\s*none/u);
  });

  it("elsewhere: the list in its place, in a wrapper laid out as if it weren't there, with no backdrop", async () => {
    expect(await render({ phone: false, open: false })).toMatch(/^<div class="mb-drawer-host"[^>]*><nav>Chats<\/nav><\/div>$/u);
  });

  it("holds the list in the same element on a phone and elsewhere, so crossing the phone's width never remounts it", async () => {
    const holder = (html) => html.match(/<(\w+)[^>]*><nav>Chats<\/nav><\/\1>/u)?.[1];
    expect([holder(await render({ phone: true, open: true })), holder(await render({ phone: false, open: false }))]).toEqual(["div", "div"]);
  });
});
