import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered, wordsIn } from "./ssrRendered.js";

// The intro's third slide, Give each bot a job: the bots' jobs show 4 s after it comes, and leaving the slide first stops
// that wait, so nothing is left ticking. The clock is the test's.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
const { default: MercbotIntro } = await import("../../src/components/mercbot/MercbotIntro.vue");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", { body: {}, activeElement: null });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The intro moved on to its third slide. */
async function onThirdSlide() {
  const intro = bareMount(MercbotIntro);
  intro.setup.next();
  intro.setup.next();
  await vi.advanceTimersByTimeAsync(0);
  return intro;
}

describe("the intro's bots' jobs", () => {
  it("aren't shown 3999ms after the third slide comes, and are at 4 s", async () => {
    const intro = await onThirdSlide();
    await vi.advanceTimersByTimeAsync(3999);
    const before = intro.setup.labelsVisible;
    await vi.advanceTimersByTimeAsync(1);
    expect([before, intro.setup.labelsVisible, vi.getTimerCount()]).toEqual([false, true, 0]);
    intro.unmount();
  });

  it("leave no wait behind when the person goes back before they show", async () => {
    const intro = await onThirdSlide();
    await vi.advanceTimersByTimeAsync(2000);
    intro.setup.previous();
    await vi.advanceTimersByTimeAsync(0);
    const left = vi.getTimerCount();
    await vi.advanceTimersByTimeAsync(2000);
    expect([intro.setup.slide, left, intro.setup.labelsVisible]).toEqual([1, 0, false]);
    intro.unmount();
  });

  it("name each bot's job once shown", async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    const jobs = async (labelsVisible) => wordsIn((await rendered(MercbotIntro, {}, (setup) => {
      setup.slide = 2;
      setup.labelsVisible = labelsVisible;
    })).html, /class="mb-intro__job"/u);
    expect([await jobs(false), await jobs(true)]).toEqual([[], ["Weekly sales report", "Inbox triage", "Invoice follow-ups"]]);
  });
});
