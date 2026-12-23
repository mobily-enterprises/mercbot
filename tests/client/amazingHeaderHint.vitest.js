import { describe, expect, it } from "vitest";
import { rule, stylesOf } from "./componentStyles.js";

// Mercbot's "tap me" bubble (and a first room's line) is said from his cloud, in the free space beside it, never over the
// door row at the header's foot, his name, his computer, the ☰ or the chat (the owner, 21 Dec 2026: it was drawn over the
// doors' names). It is placed from the cloud's own spot, so wherever a size puts the cloud the bubble goes with it.
const css = stylesOf("MercbotAmazingHeader.vue");

describe("Mercbot's hint bubble", () => {
  it("hangs from his cloud's spot, never from the header's foot where the doors are", () => {
    const hint = rule(css, ".mb-amazing__hint");
    const placed = Object.values(hint).join(" ");
    expect({
      footed: "bottom" in hint,
      fromSpot: ["--mb-spot-x", "--mb-spot-y", "--mb-spot-s"].every((name) => placed.includes(`var(${name})`)),
      spot: rule(css, ".mb-amazing__spot").transform
    }).toEqual({ footed: false, fromSpot: true, spot: "translate(var(--mb-spot-x), var(--mb-spot-y)) scale(var(--mb-spot-s))" });
  });
});
