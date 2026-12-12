import { describe, expect, it, vi } from "vitest";
import MercbotAppDock from "../../src/components/mercbot/MercbotAppDock.vue";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The app beside the chats (D-202), its header dragged back down onto the bar: Escape during the drag drops it, and the
// app stays beside the chats even when the pointer is let go over the bar. The window is a stand-in that delivers keys,
// and the page's element under the pointer is the bar.
const APP = { slug: "pets", name: "Pet care", icon: "pets", color: "teal", picture: "", path: "/apps/pets" };
const header = { closest: () => null };
const onBar = { clientX: 300, clientY: 700 };

/** The dock with its header pressed and dragged past the start of a drag: what it told its page, and the window. */
async function dragged() {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { elementFromPoint: () => ({ closest: (selector) => (selector === "[data-app-bar]" ? {} : null) }) });
  const told = { dragging: [], back: 0 };
  const dock = bareMount(MercbotAppDock, {
    app: APP, homeBase: "/w/home", width: 400,
    onDragging: (on) => told.dragging.push(on),
    onBack: () => { told.back += 1; }
  });
  dock.setup.press({ button: 0, target: header, clientX: 300, clientY: 100, pointerId: 1, currentTarget: { setPointerCapture: () => {} } });
  dock.setup.move({ clientX: 300, clientY: 140 });
  await promiseSteps();
  return { dock, told, page };
}
const key = (name) => Object.assign(new Event("keydown"), { key: name });

describe("Escape while the app beside the chats is dragged by its header", () => {
  it("drops the drag", async () => {
    const { dock, told, page } = await dragged();
    const before = [...told.dragging];
    page.dispatchEvent(key("Escape"));
    const after = [told.dragging, dock.setup.dragging];
    dock.unmount();
    expect([before, ...after]).toEqual([[true], [true, false], false]);
  });

  it("keeps the app beside the chats when it's then let go over the bar", async () => {
    const { dock, told, page } = await dragged();
    page.dispatchEvent(key("Escape"));
    dock.setup.release(onBar);
    dock.unmount();
    expect(told).toEqual({ dragging: [true, false], back: 0 });
  });

  it("puts the app back in the bar when it's let go over the bar with no Escape", async () => {
    const { dock, told } = await dragged();
    dock.setup.release(onBar);
    dock.unmount();
    expect(told).toEqual({ dragging: [true, false], back: 1 });
  });

  it("goes on dragging after a key that isn't Escape", async () => {
    const { dock, told, page } = await dragged();
    page.dispatchEvent(key("Enter"));
    const still = [told.dragging, dock.setup.dragging];
    dock.unmount();
    expect(still).toEqual([[true], true]);
  });
});
