import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createRecorder } from "../../packages/computer/src/server/recorder.js";

// What a teaching recording keeps (recorder.js): 400 steps at most, nothing after its 10 minutes, a page change to the
// address it's on already kept once, and its length never more than its 10 minutes. The tab is a stand-in that reports
// page changes as Puppeteer's does (framenavigated, of its main frame); the time is the test's own clock.

const T0 = Date.parse("2026-12-10T09:00:00.000Z");

/** A tab the person uses, its main frame going to `url` on `go(url)`; it has no page script to run (no CDP session). */
async function recordedTab(recorder) {
  const page = new EventEmitter();
  const main = { url: () => main.at, at: "about:blank" };
  Object.assign(page, {
    mainFrame: () => main,
    url: () => main.at,
    title: async () => "",
    createCDPSession: async () => {
      throw new Error("The stand-in tab has no CDP session.");
    }
  });
  await recorder.attach(page);
  return {
    go(url) {
      main.at = url;
      page.emit("framenavigated", main);
    }
  };
}

/** A recorder started on a blank tab at T0, on the test's clock, and that tab. */
async function recording(context) {
  context.mock.timers.enable({ apis: ["Date"], now: T0 });
  const recorder = createRecorder();
  const tab = await recordedTab(recorder);
  recorder.start("about:blank");
  return { recorder, tab };
}

test("a recording keeps its first 400 steps and no more", async (context) => {
  const { recorder, tab } = await recording(context);
  for (let page = 1; page <= 401; page += 1) tab.go(`https://shop.example/page-${page}`);
  const { events } = recorder.stop();
  assert.equal(events.length, 400);
  assert.deepEqual(events.at(-1), { at: 0, type: "navigate", url: "https://shop.example/page-400" });
});

test("a step at the recording's 10 minutes is kept, and one a millisecond later isn't", async (context) => {
  const { recorder, tab } = await recording(context);
  context.mock.timers.tick(10 * 60 * 1000);
  tab.go("https://shop.example/at-ten-minutes");
  context.mock.timers.tick(1);
  tab.go("https://shop.example/after-ten-minutes");
  assert.deepEqual(recorder.stop().events, [{ at: 600, type: "navigate", url: "https://shop.example/at-ten-minutes" }]);
});

test("a page change to the address the last one went to is kept once", async (context) => {
  const { recorder, tab } = await recording(context);
  tab.go("https://shop.example/cart");
  context.mock.timers.tick(2000);
  tab.go("https://shop.example/cart");
  tab.go("https://shop.example/pay");
  assert.deepEqual(recorder.stop().events, [
    { at: 0, type: "navigate", url: "https://shop.example/cart" },
    { at: 2, type: "navigate", url: "https://shop.example/pay" }
  ]);
});

test("a recording stopped after 11 minutes lasted its 10 minutes", async (context) => {
  const { recorder } = await recording(context);
  context.mock.timers.tick(11 * 60 * 1000);
  assert.equal(recorder.stop().seconds, 600);
});

test("a recording nobody stopped no longer keeps its computer busy a millisecond after its 10 minutes", async (context) => {
  const { recorder, tab } = await recording(context);
  tab.go("https://shop.example/cart");
  context.mock.timers.tick(10 * 60 * 1000);
  assert.equal(recorder.active, true, "at its 10 minutes");
  context.mock.timers.tick(1);
  assert.equal(recorder.active, false, "a millisecond later");
  assert.deepEqual(recorder.stop(), { seconds: 600, events: [{ at: 0, type: "navigate", url: "https://shop.example/cart" }] });
});
