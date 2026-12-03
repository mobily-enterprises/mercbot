import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The first-run intro's three slides: → (or Next) goes on, ← (or Previous) goes back, and on from the last finishes it.
// Keys with Ctrl, Alt or ⌘ are the browser's. Its pictures are stand-ins; the page is a stand-in that hears keys.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));

const { default: MercbotIntro } = await import("../../src/components/mercbot/MercbotIntro.vue");

afterEach(() => vi.unstubAllGlobals());

/** The intro on a page whose keys the test presses; `finished` counts its finish. */
function mountIntro() {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { body: {} });
  let finished = 0;
  const intro = bareMount(MercbotIntro, { onFinish: () => { finished += 1; } });
  const press = (key, extra = {}) => page.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key, ...extra }));
  return { intro, press, finished: () => finished, page };
}

describe("the intro", () => {
  it("goes on with →, back with ←, and finishes on from the last slide", () => {
    const { intro, press, finished } = mountIntro();
    press("ArrowLeft");
    expect(intro.setup.slide).toBe(0);
    press("ArrowRight");
    press("ArrowRight");
    expect([intro.setup.slide, finished()]).toEqual([2, 0]);
    press("ArrowLeft");
    expect(intro.setup.slide).toBe(1);
    press("ArrowRight");
    press("ArrowRight");
    expect(finished()).toBe(1);
    intro.unmount();
  });

  // The last slide's button finishes the intro and opens Mercbot: it says so (UX pass).
  it("names its button Next until the last slide, where it says Get started", () => {
    const { intro, press } = mountIntro();
    const labels = [intro.setup.nextLabel];
    press("ArrowRight");
    labels.push(intro.setup.nextLabel);
    press("ArrowRight");
    labels.push(intro.setup.nextLabel);
    expect(labels).toEqual(["Next", "Next", "Get started"]);
    intro.unmount();
  });

  it("leaves keys with Ctrl, Alt or ⌘ to the browser", () => {
    const { intro, press } = mountIntro();
    press("ArrowRight", { ctrlKey: true });
    press("ArrowRight", { altKey: true });
    press("ArrowRight", { metaKey: true });
    expect(intro.setup.slide).toBe(0);
    intro.unmount();
  });

  it("hears no keys once it's gone", () => {
    const { intro, press, finished } = mountIntro();
    intro.unmount();
    press("ArrowRight");
    press("ArrowRight");
    press("ArrowRight");
    expect([intro.setup.slide, finished()]).toEqual([0, 0]);
  });
});
