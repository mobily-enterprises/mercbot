import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { interrupt, morphFrom, movesLanded } from "../../src/components/mercbot/morph.js";
import { promiseSteps } from "./settle.js";

// What waits for a move to land (morph.js movesLanded, plan item 14): a read that answered while Mercbot flew into a room
// goes on the page the frame after his landing frame, as work put there in the landing frame itself held that last
// frame of the move on a slow phone. In a hidden tab, which draws no frames, it goes as the move ends; with no move, at
// once. The client tests have no DOM: the element is a stand-in whose move ends when the test says, and the page's
// frames are drawn when the test says.
let frames = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  interrupt();
  vi.unstubAllGlobals();
});

/** A move playing on a stand-in element, and what lands it. */
function aMovePlaying() {
  const element = {
    style: {},
    offsetWidth: 40,
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 40, height: 40 }),
    animate() {
      const listeners = { finish: [], cancel: [] };
      let landed;
      const animation = {
        finished: new Promise((land) => { landed = land; }),
        addEventListener: (type, listener) => listeners[type].push(listener),
        finish() {
          for (const listener of listeners.finish) listener();
          landed(animation);
        }
      };
      return animation;
    }
  };
  return morphFrom({ left: 0, top: 0, width: 40, height: 40 }, element);
}

/** The next frame drawn: the frame callbacks asked for so far run. */
function drawFrame() {
  const due = frames;
  frames = [];
  for (const callback of due) callback(0);
}

/** Whether `promise` has settled, after the promise steps any answer given takes. */
async function settled(promise) {
  let done = false;
  promise.then(() => { done = true; });
  await promiseSteps();
  return done;
}

describe("what waits for a move to land", () => {
  it("goes on in the frame after its landing frame, not in it", async () => {
    const move = aMovePlaying();
    const landing = movesLanded();
    move.finish();
    const asLands = await settled(landing);
    drawFrame();
    const inLandingFrame = await settled(landing);
    drawFrame();
    expect([asLands, inLandingFrame, await settled(landing)]).toEqual([false, false, true]);
  });

  it("goes on as the move ends in a hidden tab, which draws no frames", async () => {
    const move = aMovePlaying();
    const landing = movesLanded();
    document.hidden = true;
    move.finish();
    expect(await settled(landing)).toBe(true);
  });

  it("goes on at once with no move playing", async () => {
    expect([await settled(movesLanded()), frames.length]).toEqual([true, 0]);
  });
});
