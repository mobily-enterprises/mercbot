import { describe, expect, it } from "vitest";
import { flightFrames } from "../../src/components/mercbot/mercbotFlight.js";

// Mercbot moves to where it ends up (D-322): it starts where it was, at its old size, hops along the way, and lands;
// much smaller, it shrinks first and then travels; much bigger, it travels and then grows.
// Each stage of a flight eases on its own.
const EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

describe("Mercbot's flight", () => {
  it("starts where it was and at its old size, hops up halfway, turning toward where it goes, and lands in its new place", () => {
    // From the band's cloud (88px, centred at 640,60) to its place in a room (84px, centred at 560,190).
    expect(flightFrames({ left: 596, top: 16, width: 88, height: 88 }, { left: 518, top: 148, width: 84, height: 84 })).toEqual({
      duration: 560,
      frames: [
        { transform: "translate(80px, -130px) scale(1.05)", easing: EASE },
        { transform: "translate(40px, -104px) scale(1.02) rotate(-8deg)", offset: 0.45, easing: EASE },
        { transform: "translate(0px, 0px) scale(1)" }
      ]
    });
  });

  it("still hops a little when it lands where it was, as in another room", () => {
    const box = { left: 518, top: 148, width: 84, height: 84 };
    expect(flightFrames(box, box).frames[1]).toEqual({ transform: "translate(0px, -24px) scale(1) rotate(8deg)", offset: 0.45, easing: EASE });
  });

  it("from the big cloud into a room, shrinks where it is first, then travels, hopping high", () => {
    // The big cloud (240px, centred at 640,300) to its place in a room (84px, centred at 560,190).
    const { duration, frames } = flightFrames({ left: 520, top: 180, width: 240, height: 240 }, { left: 518, top: 148, width: 84, height: 84 });
    expect([duration, frames.map((frame) => frame.transform)]).toEqual([560, [
      "translate(80px, 110px) scale(2.86)",
      "translate(80px, 110px) scale(1)",
      "translate(40px, -17px) scale(1) rotate(-8deg)",
      "translate(0px, 0px) scale(1)"
    ]]);
  });

  it("back to the big cloud, travels at its room size, hopping high, then grows where it lands, moving in its own units", () => {
    // From the room (84px) to the big cloud, whose place is scaled by its parent 0.8 (a phone): 192px on the screen.
    const { frames } = flightFrames({ left: 518, top: 148, width: 84, height: 84 }, { left: 99, top: 160, width: 192, height: 192 }, 0.8);
    expect(frames.map((frame) => frame.transform)).toEqual([
      "translate(456px, -82px) scale(0.44)",
      "translate(228px, -113px) scale(0.44) rotate(-8deg)",
      "translate(0px, 0px) scale(0.44)",
      "translate(0px, 0px) scale(1)"
    ]);
  });
});
