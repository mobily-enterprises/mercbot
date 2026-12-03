import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The intro's first slide shows a demo message box whose prompt turns every 2 s and which hides at 8 s; its turning
// stops as it hides, so nothing ticks while the person reads the slide on (Speed pass, M1-6). The clock is the test's.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
const { default: MercbotIntro } = await import("../../src/components/mercbot/MercbotIntro.vue");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the intro's demo", () => {
  it("turns its prompt 3 times in its 8 s, hides, and leaves no timer running after", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { body: {} });
    const intro = bareMount(MercbotIntro);
    await vi.advanceTimersByTimeAsync(7999);
    expect([intro.setup.promptIndex, intro.setup.demoVisible]).toEqual([3, true]);
    await vi.advanceTimersByTimeAsync(1);
    expect([intro.setup.demoVisible, vi.getTimerCount()]).toEqual([false, 0]);
    intro.unmount();
  });
});
