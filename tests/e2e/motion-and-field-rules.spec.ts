import { expect, openShell, test, type Page } from "./harness";

// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

// Three rules of Mercbot's stylesheet (src/styles/mercbot.css), as the production build's page computes them, so a real
// browser: the ring round a message opened from the search palette, held then faded over 1.9 s, or held and then gone at
// once with reduced motion (docs/ui-style.md, section 8); a hidden tab holding every animation on the page where it is
// (D-44), the page's root taking `mb-motion-paused` (MercbotAvatar.vue); and the fields' 16 px floor, which is iPhone's
// WebKit's alone (`-webkit-touch-callout`), not a touch screen's in another browser. The iPhone side itself needs a
// WebKit browser, which this host's browser runtime doesn't hold (Chromium only).

/** A message opened from the search palette, as useChatScroll.js marks it, put in the app; the ring's own animation. */
const ringAt = (page: Page, at: number) => page.locator(".v-application").first().evaluate((app, time) => {
  const item = document.createElement("div");
  item.className = "mb-timeline__item mb-timeline__item--found";
  const bubble = document.createElement("div");
  bubble.className = "mb-bubble";
  bubble.textContent = "Dinner at 7?";
  item.append(bubble);
  app.append(item);
  const ring = getComputedStyle(bubble, "::after");
  const drawn = { name: ring.animationName, duration: ring.animationDuration, fill: ring.animationFillMode, shadow: ring.boxShadow };
  const animation = document.getAnimations().find((found) => {
    const effect = found.effect as KeyframeEffect;
    return effect.target === bubble && effect.pseudoElement === "::after";
  })!;
  animation.pause();
  animation.currentTime = time;
  const opacity = getComputedStyle(bubble, "::after").opacity;
  item.remove();
  return { ...drawn, opacity };
}, at);

test("a message opened from the search palette is ringed, held for 63% of 1.9 s, then faded out", async ({ page }) => {
  await openShell(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const held = await ringAt(page, 1197);
  expect(held).toEqual({ name: "mb-found-ring", duration: "1.9s", fill: "forwards", shadow: expect.stringMatching(/ 0px 0px 0px 2px$/u), opacity: "1" });
  const fading = Number((await ringAt(page, 1500)).opacity);
  expect(fading, "fading at 1.5 s").toBeGreaterThan(0);
  expect(fading, "fading at 1.5 s").toBeLessThan(1);
  expect((await ringAt(page, 1900)).opacity, "gone at 1.9 s").toBe("0");
});

test("with reduced motion, a message's ring shows for the same 1.9 s without fading, then is gone", async ({ page }) => {
  await openShell(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect((await ringAt(page, 1500)).opacity, "still whole at 1.5 s").toBe("1");
  expect((await ringAt(page, 1899)).opacity, "still whole at 1.899 s").toBe("1");
  expect((await ringAt(page, 1900)).opacity, "gone at 1.9 s").toBe("0");
});

test("while the tab is hidden every animation on the page holds, its pseudo-elements' too, and moves again when it shows", async ({ page }) => {
  await openShell(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const states = () => page.evaluate(() => {
    const probe = document.querySelector(".e2e-spinning")!;
    const mine = document.getAnimations().filter((animation) => (animation.effect as KeyframeEffect).target === probe);
    const of = (pseudo: string | null) => mine.find((animation) => (animation.effect as KeyframeEffect).pseudoElement === pseudo)!.playState;
    return {
      paused: document.documentElement.classList.contains("mb-motion-paused"),
      element: [of(null), getComputedStyle(probe).animationPlayState],
      after: [of("::after"), getComputedStyle(probe, "::after").animationPlayState]
    };
  });
  const visibility = (hide: boolean) => page.evaluate((hidden) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hide);
  // Something that moves for good, itself and its ::after, as a face's glance or a spinner does.
  await page.addStyleTag({ content: ".e2e-spinning, .e2e-spinning::after { animation: mb-found-ring 60s infinite; } .e2e-spinning::after { content: \"\"; }" });
  await page.locator(".v-application").first().evaluate((app) => {
    const probe = document.createElement("span");
    probe.className = "e2e-spinning";
    probe.textContent = "Working";
    app.append(probe);
  });
  expect(await states()).toEqual({ paused: false, element: ["running", "running"], after: ["running", "running"] });
  try {
    await visibility(true);
    expect(await states()).toEqual({ paused: true, element: ["paused", "paused"], after: ["paused", "paused"] });
  } finally {
    await visibility(false);
  }
  expect(await states()).toEqual({ paused: false, element: ["running", "running"], after: ["running", "running"] });
});

test.describe("on a touch screen in Chromium", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a field keeps its own size: the 16 px floor is iPhone's WebKit's alone", async ({ page }) => {
    await openShell(page);
    const field = await page.locator(".v-application").first().evaluate((app) => {
      const input = document.createElement("input");
      input.style.fontSize = "13px";
      app.append(input);
      const size = getComputedStyle(input).fontSize;
      input.remove();
      return { coarse: matchMedia("(pointer: coarse)").matches, callout: CSS.supports("-webkit-touch-callout", "none"), size };
    });
    expect(field).toEqual({ coarse: true, callout: false, size: "13px" });
  });
});
