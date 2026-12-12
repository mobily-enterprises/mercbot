import { connectTestDb, expect, homeWithBen, openShell, seedChat, seedMessage, shell, test, type Page } from "./harness";

// The owner's request of 2026-12-06: a Mercbot tab left open must not keep the browser busy. An idle chat's bot faces
// keep glancing around (D-44), but nothing runs on a face between glances (a running animation, even one only the
// compositor moves, has the browser draw every frame, still parts and all), and each glance is one animation the face
// starts on its irises' one layer, which the browser moves on its own (transform only), with nothing on the face
// changed: no class, attribute or style, so the face isn't drawn again (2026-12-07: a transition on each iris, the face
// drawn again for each glance, cost up to 0.8 s of main-thread work in one rhythm on a busy machine; Chrome's own work
// for each glance, about five style recalculations, is logged). After a minute with no input in the tab the faces rest,
// their eyes centred and nothing moving, so the tab costs next to nothing; the next input sets them glancing again.
// While the tab is hidden nothing moves at all. The minute passes on the page's clock (page.clock), never in real time,
// and it is held still while rest and the hidden tab are measured, their timers due then run after, so the test's own
// clock isn't counted.
// Chrome's own counters are read over windows of real time, each the measurement itself, not a wait for the product:
// one whole rhythm of the slowest bot while the faces glance (17 seconds, attached for the before and after: its CPU goes
// on the frames drawn while an iris moves), five seconds of rest and five hidden (gated): the renderer's and the GPU
// process's CPU time (SystemInfo), and the page's style recalculations, layouts and main-thread time (the DevTools
// Performance domain), against the glances seen in the window. While the faces glance the bound is on the page's own
// work (its scripts', style recalculations' and layouts' seconds), not on all main-thread time: that is wall time of
// every task, Chrome's frames for the moving irises included, and doubles on a machine busy with other runs while the
// work stays the same (2026-12-07, one test machine: 0.24 s alone and 0.53 s busy, both with 0.63 s of renderer CPU and
// 116 recalculations; the page's own work 0.09 s there and 0.10 s on the VPS).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/idle-cpu.spec.ts

test.use({ apiGuard: true });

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
    /** Chrome's counters over `work`, read once at each end. */
    const spentOn = async (work: () => Promise<unknown>) => {
      const before = await read();
      await work();
      const after = await read();
      const delta = (name: string) => Math.round((after[name] - before[name]) * 1000) / 1000;
      // The page's own work: its scripts, style recalculations and layouts (ownWork). TaskDuration is every main-thread
      // task's wall time, Chrome's own frames included, and grows with whatever else the machine runs: attached, not bound.
      const ownWork = Math.round((delta("ScriptDuration") + delta("RecalcStyleDuration") + delta("LayoutDuration")) * 1000) / 1000;
      return { rendererCpu: delta("renderer"), gpuCpu: delta("gpu"), RecalcStyleCount: delta("RecalcStyleCount"), LayoutCount: delta("LayoutCount"), ownWork, TaskDuration: delta("TaskDuration") };
    };
    // jskit-test: fixed-wait - the seconds Chrome's counters are read over: the window proves what the page does while its faces glance, rest, or the tab is hidden
    const spentOver = (ms: number) => spentOn(() => page.waitForTimeout(ms));
    // Rest and a hidden tab are measured with the page's clock held still, so what is counted is the page's own work and
    // not the test's: Playwright's running clock wakes the page every 100 ms to fire due timers itself (0.01 to 0.02 s
    // of main-thread time in 5 s, enough to cross the bound on a busy machine with nothing of Mercbot's running). Then
    // the page's timers due in those seconds run (the clock moved on by as much at once), and their work is added.
    const stillOver = async (ms: number) => {
      // Held a second ahead of the page's time, which runs on while the test asks for it.
      await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
      const still = await spentOver(ms);
      const due = await spentOn(() => page.clock.runFor(ms));
      await page.clock.resume();
      const spent = Object.fromEntries(Object.keys(still).map((name) => [name, Math.round((still[name as keyof typeof still] + due[name as keyof typeof due]) * 1000) / 1000])) as typeof still;
      return { still, due, spent };
    };
    const faces = page.locator(".mb-face--idle:not(.mb-face--still)");
    // A glance is an idle face's irises starting to move: an animation the face starts (Web Animations), or a transition
    // (each iris had its own before 2026-12-07). Each is noted by its face and the frame it starts in, so irises that start
    // moving together are one glance.
    const glanced = async () => {
      await page.evaluate(() => {
        const notes = window as unknown as { glances: Map<Element, Set<number>>, noting?: boolean };
        notes.glances = new Map();
        if (notes.noting) return;
        notes.noting = true;
        const note = (target: Element) => {
          const face = target.closest(".mb-face__pupil") && target.closest(".mb-face");
          if (!face) return;
          const frames = notes.glances.get(face) ?? new Set<number>();
          frames.add(Number(document.timeline.currentTime));
          notes.glances.set(face, frames);
        };
        document.addEventListener("transitionrun", (event) => note(event.target as Element));
        const animate = Element.prototype.animate;
        Element.prototype.animate = function noted(this: Element, ...args: Parameters<Element["animate"]>) {
          note(this);
          return animate.apply(this, args);
        };
      });
      return () => page.evaluate(() => {
        const { glances } = window as unknown as { glances: Map<Element, Set<number>> };
        return { faces: glances.size, glances: [...glances.values()].reduce((sum, frames) => sum + frames.size, 0) };
      });
    };

    // Glancing: between glances nothing runs on a face, and every idle bot's irises move: the sidebar's rows of the
    // Builder (Mercbot), Chef and Planner, the faces on the screen that aren't still.
    const count = await faces.count();
    expect(count, "idle bots' faces on the screen: the sidebar's Mercbot, Chef and Planner").toBe(3);
    const glancing = await glanced();
    await page.evaluate(() => {
      const changes = { count: 0 };
      (window as unknown as { faceChanges: typeof changes }).faceChanges = changes;
      new MutationObserver((records) => {
        changes.count += records.filter((record) => (record.target as Element).closest?.(".mb-face")).length;
      }).observe(document.body, { attributes: true, subtree: true });
    });
    const shown = await spentOver(GLANCING_MS);
    const faceChanges = await page.evaluate(() => (window as unknown as { faceChanges: { count: number } }).faceChanges.count);
    const endless = await playingInFaces(page, true);
    const seen = await glancing();
    expect(endless, "animations on the faces that never end").toBe(0);
    expect(seen.faces, "idle faces that glanced in one rhythm").toBe(count);

    // A minute with no input, on the page's clock: the faces rest, and the tab costs next to nothing.
    await page.clock.fastForward(REST_MS + 1000);
    await settled();
    await expect.poll(() => playingInFaces(page)).toBe(0);
    const { still, due, spent: resting } = await stillOver(QUIET_MS);
    const facesResting = await page.locator(".mb-face--resting").count();

    // The next input: the faces glance again.
    const woken = await glanced();
    await page.mouse.move(400, 300);
    await expect.poll(async () => (await woken()).faces, { timeout: 20000 }).toBe(count);

    // A hidden tab: no face moves and nothing is drawn until the tab shows again.
    const visibility = (isHidden: boolean) => page.evaluate((hide) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hide ? "hidden" : "visible") });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hide });
      document.dispatchEvent(new Event("visibilitychange"));
    }, isHidden);
    await visibility(true);
    await expect.poll(() => playingInFaces(page)).toBe(0);
    const quiet = await stillOver(QUIET_MS);
    const hidden = quiet.spent;
    // The counters, for the before and after of a change (the run's report keeps them; a passing run prints none).
    await testInfo.attach("idle-cpu.json", {
      body: JSON.stringify({
        glancing: { seconds: GLANCING_MS / 1000, ...shown, endlessFaceAnimations: endless, facesGlanced: seen.faces, glances: seen.glances, faceChanges },
        resting: { seconds: QUIET_MS / 1000, ...resting, still: still.TaskDuration, timers: due.TaskDuration, facesResting },
        hidden: { seconds: QUIET_MS / 1000, ...hidden, still: quiet.still.TaskDuration, timers: quiet.due.TaskDuration }
      }, null, 2),
      contentType: "application/json"
    });
    await visibility(false);

    expect(shown.LayoutCount, "layouts in 17 seconds of glancing").toBeLessThanOrEqual(2);
    expect(faceChanges, `changes to a face's classes, attributes or styles in 17 seconds of glancing, over ${seen.glances} glances`).toBe(0);
    expect(shown.ownWork, "seconds of the page's own scripts, style recalculations and layouts in 17 seconds of glancing").toBeLessThanOrEqual(0.3);
    expect(resting.RecalcStyleCount, "style recalculations in 5 seconds of rest").toBeLessThanOrEqual(2);
    expect(resting.LayoutCount, "layouts in 5 seconds of rest").toBeLessThanOrEqual(2);
    // The page's own work at rest, as while glancing: all main-thread wall time (TaskDuration, attached above) grows with
    // whatever else the machine runs (0.073 s on a busy test machine with 0.001 s of the page's own).
    expect(resting.ownWork, "seconds of the page's own scripts, style recalculations and layouts in 5 seconds of rest").toBeLessThanOrEqual(0.01);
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
