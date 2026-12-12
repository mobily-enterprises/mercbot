import { describe, expect, it } from "vitest";
import { partCentre } from "../../src/components/mercbot/avatarSparkles.js";

// Where each of a face's sparkles twinkles from in the attention mood (D-44, MercbotAvatar.vue): the middle of the
// sparkle's own box, in the face's units. A circle's or an ellipse's is its centre, a rect's its middle, and a path's
// the middle of the box its points span, measured along its curves and arcs.
const path = (d) => partCentre({ tag: "path", attrs: { d } });

describe("where a sparkle twinkles from", () => {
  it("is a circle's or an ellipse's centre", () => {
    expect([partCentre({ tag: "circle", attrs: { cx: "40", cy: "30", r: "3" } }), partCentre({ tag: "ellipse", attrs: { cx: 41, cy: 31, rx: 2, ry: 1 } })])
      .toEqual([[40, 30], [41, 31]]);
  });

  it("is a rect's middle", () => {
    expect(partCentre({ tag: "rect", attrs: { x: "10", y: "20", width: "6", height: "4" } })).toEqual([13, 22]);
  });

  it("is the middle of a path of lines, horizontal and vertical, absolute and relative", () => {
    expect([path("M0 0 h8 v4 H2 V-2"), path("m1 1 2 0 0 2")]).toEqual([[4, 1], [2, 2]]);
  });

  it("measures a cubic curve along its bulge, absolute and relative", () => {
    expect([path("M0 0 C0 10 10 10 10 0"), path("M10 10 c0 10 10 10 10 0")]).toEqual([[5, 3.75], [15, 13.75]]);
  });

  it("measures a quadratic curve along its bulge, absolute and relative", () => {
    expect([path("M0 0 Q5 10 10 0"), path("M10 10 q5 10 10 0")]).toEqual([[5, 2.5], [15, 12.5]]);
  });

  it("measures an arc on the side its sweep takes it, absolute and relative", () => {
    expect([path("M10 10 A5 5 0 0 1 20 10"), path("M10 10 a5 5 0 0 1 10 0"), path("M10 10 a5 5 0 0 0 10 0")]).toEqual([[15, 7.5], [15, 7.5], [15, 12.5]]);
  });

  it("takes a large arc the long way round, on the side its sweep takes it", () => {
    expect([path("M0 0 A10 10 0 1 1 10 10"), path("M0 0 A10 10 0 1 0 10 10")]).toEqual([[10, 0], [0, 10]]);
  });

  it("grows an arc too small to reach its end until it does", () => {
    expect(path("M0 0 A1 1 0 0 1 10 0")).toEqual([5, -2.5]);
  });

  it("goes back to a path's start once it's closed", () => {
    expect([path("M0 0 L10 0 L10 10 Z l-5 -5"), path("M30 40 h-6 v-4 z")]).toEqual([[2.5, 2.5], [27, 38]]);
  });
});
