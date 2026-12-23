import type { Knex } from "knex";
import { COMPUTER, amazingDevice } from "./amazing";
import { connectTestDb, expect, homeWithBen, makeChat, seedMessages, shell, test, type Page } from "./harness";

// Amazing mode at rest (plan item 14, with item 2's sleep; amazing-journeys.md J1 step 6, J15 step 1): once Mercbot has
// fallen asleep, 30 seconds with no input, the page runs no animation but the sleep's own: in his chat his breathing and
// the "z" rising above him, which ends after two minutes, leaving the breathing; in a room the room's own motion (its
// cast's bob, rain, steam, a fan) held still, and the sleeping Mercbot's "z" the one thing moving. The 30 seconds pass on
// the page's clock (page.clock), never in real time, and what runs is read from the page itself (document.getAnimations,
// every CSS animation, transition and Web Animation playing).
//
// And entering a room on a slow phone has no janky frames: at 390 by 844, with the CPU slowed four times (Chrome's
// Emulation.setCPUThrottlingRate, as DevTools' "4x slowdown"), every frame's gap (requestAnimationFrame) and every long
// animation frame Chrome reports (PerformanceObserver "long-animation-frame") while Mercbot flies into the room are
// measured and attached; none may take longer than LONG_FRAME_MS. This test has no clock of its own: a frame is real time.
//
// One home of the file's own (harness.ts homeWithBen: Ben Rossi a member, the owner's bot Chef, Mercbot its main bot) with
// a room, "Launch party" (Ben and Chef) with 50 messages said, made once for the file and removed after it. The device is in amazing mode,
// past its first visits (amazing.ts amazingDevice).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/amazing-resting-motion.spec.ts

/** Mercbot falls asleep after this long with no input (MercbotAmazingHeader.vue SLEEPS_AFTER_MS), and a moment more. */
const ASLEEP_AFTER_MS = 31_000;
/** How long the sleeping "z" rises, in ms: two minutes (P17). */
const Z_FOR_MS = 120_000;
/** How long a frame may take on the slowed phone: the plan's 50 ms (plan.md item 14), Chrome's own long-frame bound. */
const LONG_FRAME_MS = 50;
const PHONE = { width: 390, height: 844 };
const ROOM = "Launch party";
/** How many messages the room has had, as one in use does. */
const SAID = 50;

type Shared = { knex: Knex; home: Awaited<ReturnType<typeof homeWithBen>>; roomId: string };
let shared: Shared;

/**
 * What runs on the page now: each animation playing (paused and finished ones aren't), as its name and the first class of
 * what it moves ("mb-amazing-breathe on mb-amazing__float"), sorted; a transition as "transition <property>", a Web
 * Animation as "animate".
 */
const running = (page: Page) => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running").map((animation) => {
  const target = (animation.effect as KeyframeEffect | null)?.target as Element | null;
  const name = animation instanceof CSSAnimation ? animation.animationName : animation instanceof CSSTransition ? `transition ${animation.transitionProperty}` : "animate";
  const classes = target ? String(target.getAttribute("class") || target.tagName).trim().split(/\s+/u)[0] : "";
  // Whose: the thing it's part of, by its name (a figure, Mercbot), where it has one.
  const whose = target?.closest("[aria-label]")?.getAttribute("aria-label");
  return `${name.replace(/-[0-9a-f]{8}$/u, "")} on ${classes}${whose ? ` (${whose})` : ""}`;
}).sort());

/** How long the page's clock is moved on at rest, and in what steps: what a timer starts (a glance, a mood) is caught. */
const AT_REST_MS = 60_000;
const AT_REST_STEP_MS = 5_000;

/**
 * What runs on the page sampled `times` times over about a second of real time, every name seen once, sorted; and, with
 * `clockFor`, then sampled again after each step of that long on the page's clock (page.clock.runFor, which fires every
 * timer due on the way), so an animation a timer starts every few seconds is seen too.
 */
async function runningOver(page: Page, { times = 8, clockFor = 0 } = {}) {
  const seen = new Set<string>();
  for (let at = 0; at < times; at += 1) {
    for (const name of await running(page)) seen.add(name);
    // jskit-test: fixed-wait - the real-time sampling window itself: CSS animations play on the document's timeline, which page.clock doesn't move, so what runs is read eight times over about a second of real time; the timers' part is page.clock's, below
    await page.waitForTimeout(125);
  }
  for (let moved = 0; moved < clockFor; moved += AT_REST_STEP_MS) {
    await page.clock.runFor(AT_REST_STEP_MS);
    for (const name of await running(page)) seen.add(name);
  }
  return [...seen].sort();
}

/**
 * Once what the page's opening started (a flight, a card rising, a room's way in) has played: only endless loops run, and
 * the `sleeping` animations (by name), the sleep's own, which end only after two minutes.
 */
const opened = (page: Page, sleeping: string[] = []) => expect.poll(() => page.evaluate((kept) => document.getAnimations()
  .filter((animation) => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity
    && !(animation instanceof CSSAnimation && kept.some((name) => animation.animationName.startsWith(name))))
  .map((animation) => `${animation instanceof CSSAnimation ? animation.animationName : animation instanceof CSSTransition ? animation.transitionProperty : "animate"} on ${((animation.effect as KeyframeEffect | null)?.target as Element | null)?.getAttribute("class") || ""}`), sleeping), { message: "the page's opening moves played" }).toEqual([]);

const header = (page: Page) => page.locator("header.mb-amazing");
const sign = (page: Page, title: string) => page.getByRole("button", { name: `${title}: the room's card`, exact: true });
const door = (page: Page, title: string) => page.getByRole("navigation", { name: "Your rooms" }).getByRole("button", { name: `Door to ${title}`, exact: true });

async function inMercbotsChat(page: Page) {
  await expect(shell.chat(page, "Mercbot")).toBeVisible();
  await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
}

test.beforeAll(async ({ browser }) => {
  const knex = connectTestDb();
  const page = await browser.newPage({ viewport: COMPUTER });
  try {
    const home = await homeWithBen(page, knex, { people: 1, bots: 1 });
    const room = await makeChat(page, { title: ROOM, people: [home.ben], bots: [home.chef] }, home.path);
    // A room in use: its conversation so far, Ben and Chef in turn, some of it formatted, read as the room opens.
    await seedMessages(knex, { homeId: home.homeId, chatId: room.id, rows: Array.from({ length: SAID }, (_, at) => (at % 2
      ? { botId: home.chef, body: { text: `Plan step ${at}: **balloons** in the hall, then the _cake_ at seven.\n\n- lights\n- music` } }
      : { userId: home.ben, body: { text: `What about step ${at}? I can bring chairs.` } })) });
    shared = { knex, home, roomId: String(room.id) };
  } finally {
    await page.close();
  }
});

test.afterAll(async () => {
  if (!shared) return;
  await shared.home.remove();
  await shared.knex.destroy();
});

test("asleep in his chat, only his breathing and the \"z\" move, the \"z\" for two minutes; the next input wakes him with a stretch", async ({ page }) => {
  await page.setViewportSize(COMPUTER);
  await amazingDevice(page);
  await page.clock.install();
  await page.goto(shared.home.path);
  await inMercbotsChat(page);
  await expect(header(page), "awake as the page opens").not.toHaveClass(/mb-amazing--asleep/u);
  // His hello written, nothing works in his chat: the page at rest.
  await expect(page.locator("[aria-label='Working']"), "his chat quiet").toHaveCount(0);

  await page.clock.fastForward(ASLEEP_AFTER_MS);
  await expect(header(page)).toHaveClass(/mb-amazing--asleep/u);
  await opened(page, ["mb-amazing-z"]);
  expect(await runningOver(page, { clockFor: AT_REST_MS }), "what moves while he sleeps").toEqual(["mb-amazing-breathe on mb-amazing__float", "mb-amazing-z on mb-amazing__z"]);

  // The "z" rises for two minutes, then stays gone (P17): its own animation's end, which the test plays to.
  const z = page.locator(".mb-amazing__z");
  const timing = await z.evaluate((element) => {
    const [rising] = element.getAnimations();
    const ends = rising.effect!.getComputedTiming().endTime;
    rising.currentTime = Number(ends);
    return { ends, state: rising.playState };
  });
  expect(timing).toEqual({ ends: Z_FOR_MS, state: "finished" });
  await expect(z).toHaveCSS("opacity", "0");
  expect(await runningOver(page, { clockFor: AT_REST_MS }), "what moves once the \"z\" is done").toEqual(["mb-amazing-breathe on mb-amazing__float"]);

  // A touch of the mouse wakes him: eyes open, a stretch, and his float again.
  await page.mouse.move(400, 400);
  await expect(header(page)).not.toHaveClass(/mb-amazing--asleep/u);
  await expect(page.locator(".mb-amazing__move--stretch")).toHaveCount(1);
  await expect(z).toHaveCount(0);
});

test("asleep in a room, the room's own motion holds still and only the sleeping Mercbot's \"z\" moves", async ({ page }) => {
  await page.setViewportSize(COMPUTER);
  await amazingDevice(page);
  await page.clock.install();
  await page.goto(`${shared.home.path}?chat=${shared.roomId}`);
  await expect(sign(page, ROOM)).toBeVisible();
  await opened(page);
  const awake = await runningOver(page);
  console.log(`[moving] in the room while awake: ${awake.join("; ") || "nothing"}`);
  test.info().annotations.push({ type: "moving while awake", description: awake.join("; ") || "nothing" });

  await page.clock.fastForward(ASLEEP_AFTER_MS);
  await expect(header(page)).toHaveClass(/mb-amazing--asleep/u);
  await opened(page);
  expect(await runningOver(page, { clockFor: AT_REST_MS }), "what moves in the room while he sleeps").toEqual(["mb-float on mb-face__layer (Mercbot: you, your homes and what you can do here)"]);
});

// The window measured is the entry the person watches move: from the first frame after Mercbot's flight into the room
// starts (its Web Animation, morph.js, on his [data-mercbot-face]) until it ends. The tap's own frame and the frame that
// sets the room up come before any motion, so a slow frame there is a wait before the move, not a jank in it. And
// Playwright's trace keeps no DOM snapshots in this file (one test's own `use` would need a worker of its own): each
// action's snapshot walks the whole page on the page's own main thread, and would be measured as the app's.
test.use({ trace: "off" });

test(`entering a room on a phone with its CPU slowed four times takes no frame longer than ${LONG_FRAME_MS} ms`, async ({ page }) => {
  await page.setViewportSize(PHONE);
  await amazingDevice(page);
  await page.goto(shared.home.path);
  await inMercbotsChat(page);
  await opened(page);
  const at = (await door(page, ROOM).boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  try {
    await page.evaluate(() => {
      let landed = () => {};
      const kept = {
        frames: [] as number[], long: [] as Array<{ start: number; duration: number; blocking: number; tasks: number; frameCallbacks: number; styleLayoutPaint: number; scripts: string[] }>, on: true, flight: [0, 0],
        // The first frame after the flight ends, the measured window's last.
        landed: new Promise<void>((done) => (landed = done))
      };
      Object.assign(window, { framesKept: kept });
      // Mercbot's flight, as it starts and as it ends.
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        const animation = animate.call(this, keyframes, options);
        if (!kept.flight[0] && this.matches("[data-mercbot-face]")) {
          kept.flight[0] = performance.now();
          const ended = () => {
            kept.flight[1] = performance.now();
            requestAnimationFrame(() => landed());
          };
          animation.finished.then(ended, ended);
        }
        return animation;
      };
      const frame = (now: number) => {
        kept.frames.push(now);
        if (kept.on) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { blockingDuration: number; renderStart: number; styleAndLayoutStart: number; scripts?: Array<{ sourceURL: string; invoker: string; duration: number }> }>) {
          // Where its time went: its tasks before rendering, then the frame's style and layout, then the rest of the
          // rendering (requestAnimationFrame callbacks, ResizeObserver, paint).
          const end = entry.startTime + entry.duration;
          const render = entry.renderStart || end;
          const layout = entry.styleAndLayoutStart || end;
          kept.long.push({
            start: entry.startTime,
            duration: Math.round(entry.duration),
            blocking: Math.round(entry.blockingDuration),
            tasks: Math.round(render - entry.startTime),
            frameCallbacks: Math.round(layout - render),
            styleLayoutPaint: Math.round(end - layout),
            scripts: (entry.scripts || []).map((script) => `${Math.round(script.duration)} ms ${script.invoker} ${script.sourceURL.split("/").pop()}`)
          });
        }
      }).observe({ type: "long-animation-frame" });
    });
    // The door under Mercbot goes in at its first tap (MercbotDoorRow.vue): the move measured, with where its time went.
    // Nothing of the test's runs while it's measured (Playwright's own script, or a look at the page's animations, which
    // makes the page work out its style, would take the page's time inside the window): the tap is at the door's middle,
    // and the page is left alone until the first frame after the flight ends, by the flight's own end. Only then is the
    // room waited for inside the page, until its sign shows and its moves have played.
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await page.evaluate((title) => (window as unknown as { framesKept: { landed: Promise<void> } }).framesKept.landed.then(() => new Promise<void>((done) => {
      const look = () => {
        const shown = document.querySelector(`[aria-label="${title}: the room's card"]`);
        const moving = document.getAnimations().some((animation) => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity);
        if (shown && !moving) done();
        else setTimeout(look, 250);
      };
      look();
    })), ROOM);
    await expect(sign(page, ROOM)).toBeVisible();
    const measured = await page.evaluate(() => {
      const kept = (window as unknown as { framesKept: { frames: number[]; long: Array<{ start: number; duration: number; blocking: number; tasks: number; frameCallbacks: number; styleLayoutPaint: number; scripts: string[] }>; on: boolean; flight: number[] } }).framesKept;
      kept.on = false;
      const [from, to] = kept.flight;
      // The frames that start once the flight has started, up to the first one after it ends.
      const shown = kept.frames.filter((at) => at >= from);
      const ending = shown.findIndex((at) => at >= to);
      const inFlight = ending < 0 ? shown : shown.slice(0, ending + 1);
      const gaps = inFlight.slice(1).map((at, index) => at - inFlight[index]).sort((a, b) => a - b);
      const longFrames = kept.long.filter((entry) => entry.start >= from && entry.start < to).map(({ start, ...entry }) => ({ ...entry, at: Math.round(start - from) }));
      const at = (share: number) => Math.round(gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * share))] || 0);
      // What the page was sent while it flew, each as when its answer ended: work that lands in the flight.
      const answers = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((entry) => entry.responseEnd >= from && entry.responseEnd < to)
        .map((entry) => `${Math.round(entry.responseEnd - from)} ms ${new URL(entry.name).pathname}`);
      return { flown: Boolean(from && to), flight: Math.round(to - from), frames: gaps.length, median: at(0.5), p95: at(0.95), longest: Math.round(gaps.at(-1) || 0), longFrames, answers };
    });
    await test.info().attach("frames entering a room at 4x slowdown", { body: JSON.stringify(measured, null, 2), contentType: "application/json" });
    // Said in the run's output too, as the measurement it is.
    console.log(`[frames] entering a room at 4x slowdown: ${JSON.stringify(measured)}`);
    test.info().annotations.push({ type: "frames", description: `${measured.frames} frames, median ${measured.median} ms, p95 ${measured.p95} ms, longest ${measured.longest} ms; long animation frames: ${measured.longFrames.map((entry) => entry.duration).join(", ") || "none"}` });
    expect(measured.flown, "Mercbot flew into the room").toBe(true);
    expect(measured.longFrames.filter((entry) => entry.duration > LONG_FRAME_MS), "long animation frames entering the room").toEqual([]);
    expect(measured.longest, "the longest gap between frames").toBeLessThanOrEqual(LONG_FRAME_MS);
  } finally {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => null);
  }
});
