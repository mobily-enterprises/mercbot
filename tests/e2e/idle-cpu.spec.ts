import { connectTestDb, expect, homeWithBen, openShell, seedChat, seedMessage, shell, test, type Page } from "./harness";

// The owner's request of 2026-12-06: a Mercbot tab left open must not keep the browser busy. An idle chat's bot faces
// keep glancing around (D-44), but nothing runs on a face between glances (a running animation, even one only the
// compositor moves, has the browser draw every frame, still parts and all), and each glance is one transition the
// browser moves on its own (transform only). After a minute with no input in the tab the faces rest, their eyes centred
// and nothing moving, so the tab costs next to nothing; the next input sets them glancing again. While the tab is hidden
// nothing moves at all. The minute passes on the page's clock (page.clock), never in real time. Chrome's own counters
// are read over windows of real time, each the measurement itself, not a wait for the product: one whole rhythm of the
// slowest bot while the faces glance (17 seconds, logged for the before and after: its CPU goes on the frames drawn
// while an iris moves), five seconds of rest and five hidden (gated): the renderer's and the GPU process's CPU time
// (SystemInfo), and the page's style recalculations, layouts and main-thread time (the DevTools Performance domain).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/idle-cpu.spec.ts

type Metrics = Record<string, number>;
const GLANCING_MS = 17000;
const QUIET_MS = 5000;
const REST_MS = 60000;

/** Animations and transitions playing on a part inside a bot's face; `forGood`, only those that never end. */
const playingInFaces = (page: Page, forGood = false) => page.evaluate((endless) => document.getAnimations()
  .filter((animation) => {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    return target instanceof Element && Boolean(target.closest(".mb-face")) && animation.playState === "running"
      && (!endless || animation.effect?.getTiming().iterations === Infinity);
  }).length, forGood);

test("an idle chat's bot faces glance with nothing running between glances, rest after a minute with no input at next to no cost, glance again on input, and hold still while the tab is hidden", async ({ page }, testInfo) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  try {
    const chat = await seedChat(knex, { homeId: home.homeId, title: `Kitchen ${home.stamp}`, people: [home.owner, home.ben], bots: [home.chef] });
    await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, userId: home.ben, body: { text: "Is the oven on?", authorName: "Ben Rossi" } });
    await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, botId: home.chef, body: { text: "Yes, since six." } });
    await page.clock.install();
    await openShell(page, `?chat=${chat.id}`, home.path);
    await expect(page.locator(".mb-message--bot .mb-bubble")).toHaveText("Yes, since six.");
    await expect(shell.section(page, "Bots").locator(".mb-row__name"), "the home's bots").toHaveText(["Mercbot", "Chef", "Planner"]);
    await page.evaluate(() => document.fonts.ready);

    // Settled: nothing left of the screen's opening (its transitions and one-off animations) is still playing.
    const settled = () => expect.poll(() => page.evaluate(() => document.getAnimations()
      .filter((animation) => animation.playState === "running" && Number(animation.effect?.getTiming().iterations) !== Infinity
        && !((animation.effect as KeyframeEffect).target as Element | null)?.closest(".mb-face"))
      .map((animation) => `${(animation as CSSAnimation).animationName || (animation as CSSTransition).transitionProperty} on ${((animation.effect as KeyframeEffect).target as Element | null)?.className}`)), { timeout: 15000 }).toEqual([]);
    await settled();

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const browserCdp = await page.context().browser()!.newBrowserCDPSession();
    const read = async (): Promise<Metrics> => {
      const { processInfo } = await browserCdp.send("SystemInfo.getProcessInfo") as { processInfo: Array<{ type: string, cpuTime: number }> };
      const cpuOf = (kind: string) => processInfo.filter(({ type }) => type === kind).reduce((sum, { cpuTime }) => sum + cpuTime, 0);
      return { ...Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value])), renderer: cpuOf("renderer"), gpu: cpuOf("GPU") };
    };
    const spentOver = async (ms: number) => {
      const before = await read();
      // jskit-test: fixed-wait - the seconds Chrome's counters are read over: the window proves what the page does while its faces glance, rest, or the tab is hidden
      await page.waitForTimeout(ms);
      const after = await read();
      const delta = (name: string) => Math.round((after[name] - before[name]) * 1000) / 1000;
      return { rendererCpu: delta("renderer"), gpuCpu: delta("gpu"), RecalcStyleCount: delta("RecalcStyleCount"), LayoutCount: delta("LayoutCount"), TaskDuration: delta("TaskDuration") };
    };
    const faces = page.locator(".mb-face--idle:not(.mb-face--still)");
    const glanced = async () => {
      await page.evaluate(() => {
        const seen = new Set<Element>();
        (window as unknown as { glancedFaces: Set<Element> }).glancedFaces = seen;
        document.addEventListener("transitionrun", (event) => {
          const face = (event.target as Element).closest(".mb-face__pupil") && (event.target as Element).closest(".mb-face");
          if (face) seen.add(face);
        });
      });
      return () => page.evaluate(() => (window as unknown as { glancedFaces: Set<Element> }).glancedFaces.size);
    };

    // Glancing: between glances nothing runs on a face, and every idle bot's irises move: the sidebar's rows of the
    // Builder (Mercbot), Chef and Planner, the faces on the screen that aren't still.
    const count = await faces.count();
    expect(count, "idle bots' faces on the screen: the sidebar's Mercbot, Chef and Planner").toBe(3);
    const glancing = await glanced();
    const shown = await spentOver(GLANCING_MS);
    const endless = await playingInFaces(page, true);
    console.log(`idle-cpu over ${GLANCING_MS / 1000} s, glancing: ${JSON.stringify({ ...shown, endlessFaceAnimations: endless, facesGlanced: await glancing() })}`);
    expect(endless, "animations on the faces that never end").toBe(0);
    expect(await glancing(), "idle faces that glanced in one rhythm").toBe(count);

    // A minute with no input, on the page's clock: the faces rest, and the tab costs next to nothing.
    await page.clock.fastForward(REST_MS + 1000);
    await settled();
    await expect.poll(() => playingInFaces(page)).toBe(0);
    const resting = await spentOver(QUIET_MS);
    console.log(`idle-cpu over ${QUIET_MS / 1000} s, resting: ${JSON.stringify({ ...resting, facesResting: await page.locator(".mb-face--resting").count() })}`);

    // The next input: the faces glance again.
    const woken = await glanced();
    await page.mouse.move(400, 300);
    await expect.poll(woken, { timeout: 20000 }).toBe(count);

    // A hidden tab: no face moves and nothing is drawn until the tab shows again.
    const visibility = (isHidden: boolean) => page.evaluate((hide) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hide ? "hidden" : "visible") });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hide });
      document.dispatchEvent(new Event("visibilitychange"));
    }, isHidden);
    await visibility(true);
    await expect.poll(() => playingInFaces(page)).toBe(0);
    const hidden = await spentOver(QUIET_MS);
    console.log(`idle-cpu over ${QUIET_MS / 1000} s, hidden: ${JSON.stringify(hidden)}`);
    await testInfo.attach("idle-cpu.json", { body: JSON.stringify({ shown, resting, hidden }, null, 2), contentType: "application/json" });
    await visibility(false);

    expect(shown.LayoutCount, "layouts in 17 seconds of glancing").toBeLessThanOrEqual(2);
    expect(shown.TaskDuration, "seconds of main-thread work in 17 seconds of glancing").toBeLessThanOrEqual(0.5);
    expect(resting.RecalcStyleCount, "style recalculations in 5 seconds of rest").toBeLessThanOrEqual(2);
    expect(resting.LayoutCount, "layouts in 5 seconds of rest").toBeLessThanOrEqual(2);
    expect(resting.TaskDuration, "seconds of main-thread work in 5 seconds of rest").toBeLessThanOrEqual(0.05);
    expect(resting.rendererCpu, "renderer CPU seconds in 5 seconds of rest, the floor of a page with nothing moving (about 0.04 s here, hidden or not)").toBeLessThanOrEqual(0.1);
    expect(hidden.rendererCpu + hidden.gpuCpu, "renderer and GPU CPU seconds in 5 hidden seconds").toBeLessThanOrEqual(0.1);
    expect(hidden.LayoutCount + hidden.RecalcStyleCount, "restyles and layouts in 5 hidden seconds").toBe(0);
    await cdp.detach();
    await browserCdp.detach();
  } finally {
    await home.remove();
    await knex.destroy();
  }
});
