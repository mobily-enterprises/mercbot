import { nextTick, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import AppSwipeRow from "../../src/components/apps/AppSwipeRow.vue";
import { bareMountChild } from "./bareMount.js";

// A list's or table's row that swipes (AppSwipeRow.vue, D-165): a finger moved left past 80 px and let go asks for the
// row's swipe, and the click that ends that swipe is no click; a mouse, a pen or a cancelled touch never swipes. A list's
// row that goes slides out and stays out while its steps run, then comes back if it's still there; with reduced motion
// it doesn't slide, but the swipe still counts. The pointer events are the browser's, as the row receives them.
const pointer = (pointerType, clientX, clientY = 100) => ({ pointerType, pointerId: 1, clientX, clientY });

function row({ tag = "div", reduced = false } = {}) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: reduced }) });
  const said = [];
  const props = reactive({ swipes: true, tag, label: "Got it", holding: false });
  const mounted = bareMountChild(AppSwipeRow, () => ({ ...props, onSwipe: () => said.push("swipe"), onClick: () => said.push("click") }));
  mounted.state().row = { offsetWidth: 320 };
  /** A finger (or `pointerType`) put down at x 300, moved to each of `xs`, then let go (or cancelled), then the click. */
  const swipe = (xs, { pointerType = "touch", cancelled = false } = {}) => {
    const state = mounted.state();
    state.down(pointer(pointerType, 300));
    for (const x of xs) state.move(pointer(pointerType, x));
    state.end(cancelled);
    state.click({});
  };
  return { said, props, swipe, state: mounted.state, unmount: mounted.unmount };
}

describe("a row's swipe", () => {
  it("a finger past 80 px asks for the swipe, and the click ending it is no click", () => {
    const { said, swipe, unmount } = row();
    swipe([290, 210]);
    expect(said).toEqual(["swipe"]);
    unmount();
  });

  it("a finger let go short of 80 px springs back, asks for nothing and is no click", () => {
    const { said, swipe, state, unmount } = row();
    swipe([290, 230]);
    expect([said, state().offset]).toEqual([[], 0]);
    unmount();
  });

  it("a tap with no move is the row's click", () => {
    const { said, swipe, unmount } = row();
    swipe([]);
    expect(said).toEqual(["click"]);
    unmount();
  });

  it("a mouse dragged past 80 px never swipes", () => {
    const { said, swipe, unmount } = row();
    swipe([290, 210], { pointerType: "mouse" });
    expect(said).toEqual(["click"]);
    unmount();
  });

  it("a touch the browser cancelled past 80 px never swipes", () => {
    const { said, swipe, unmount } = row();
    swipe([290, 210], { cancelled: true });
    expect(said).toEqual([]);
    unmount();
  });
});

describe("a list's row that goes", () => {
  it("slides out of the way and stays out while its steps run", () => {
    const { swipe, state, unmount } = row();
    swipe([290, 210]);
    expect([state().out, state().offset]).toEqual([true, -320]);
    unmount();
  });

  it("comes back once its steps are done and it is still there", async () => {
    const { props, swipe, state, unmount } = row();
    props.holding = true;
    await nextTick();
    swipe([290, 210]);
    props.holding = false;
    await nextTick();
    expect([state().out, state().offset]).toEqual([false, 0]);
    unmount();
  });

  it("with reduced motion doesn't slide, and its swipe still counts", () => {
    const { said, swipe, state, unmount } = row({ reduced: true });
    swipe([290, 210]);
    expect([said, state().out, state().offset]).toEqual([["swipe"], false, 0]);
    unmount();
  });
});

describe("a table's row that goes", () => {
  it("springs back rather than sliding out", () => {
    const { said, swipe, state, unmount } = row({ tag: "tr" });
    swipe([290, 210]);
    expect([said, state().out, state().offset]).toEqual([["swipe"], false, 0]);
    unmount();
  });
});
