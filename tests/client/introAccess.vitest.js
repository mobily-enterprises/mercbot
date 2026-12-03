import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

// The first-run intro for a person using a keyboard or a screen reader: Previous back to the first slide, which has no
// Previous, hands its focus to Next rather than dropping it on the page; and each slide is said as it comes. Its
// pictures are stand-ins; the page is a stand-in that hears keys and knows which control has focus.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));

const { default: MercbotIntro } = await import("../../src/components/mercbot/MercbotIntro.vue");

afterEach(() => vi.unstubAllGlobals());

/** The intro on a page whose keys the test presses, with its two buttons as stand-ins that take focus. */
function mountIntro() {
  const page = new EventTarget();
  const document = { body: {}, activeElement: null };
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", document);
  const intro = bareMount(MercbotIntro);
  const buttons = { next: { focus: vi.fn() }, previous: { focus: vi.fn() } };
  // The buttons are pills (MercbotPill), whose element is their $el.
  intro.setup.nextButton = { $el: buttons.next };
  intro.setup.previousButton = { $el: buttons.previous };
  const press = (key) => page.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key }));
  return { intro, press, buttons, document };
}

describe("the intro by keyboard", () => {
  it("gives Next the focus when Previous, pressed on the second slide, goes away", async () => {
    const { intro, buttons, document } = mountIntro();
    intro.setup.next();
    document.activeElement = buttons.previous;
    intro.setup.previous();
    await nextTick();
    expect([intro.setup.slide, buttons.next.focus.mock.calls.length]).toEqual([0, 1]);
    intro.unmount();
  });

  it("leaves the focus where it was when ← goes back with the focus elsewhere", async () => {
    const { intro, press, buttons } = mountIntro();
    press("ArrowRight");
    press("ArrowLeft");
    await nextTick();
    expect([intro.setup.slide, buttons.next.focus.mock.calls.length]).toEqual([0, 0]);
    intro.unmount();
  });
});

describe("the intro for a screen reader", () => {
  const said = (html) => /<p class="[^"]*" aria-live="polite">([^<]*)<\/p>/u.exec(html)?.[1];

  it("says which slide of three comes, as it comes", async () => {
    // Its pictures' timers run on the test's clock, so none outlives the test.
    vi.useFakeTimers();
    expect(said((await rendered(MercbotIntro)).html)).toBe("Slide 1 of 3: Meet your bot");
    expect(said((await rendered(MercbotIntro, {}, (setup) => { setup.slide = 1; })).html)).toBe("Slide 2 of 3: Its own computer");
    expect(said((await rendered(MercbotIntro, {}, (setup) => { setup.slide = 2; })).html)).toBe("Slide 3 of 3: Give each bot a job");
    vi.useRealTimers();
  });
});
