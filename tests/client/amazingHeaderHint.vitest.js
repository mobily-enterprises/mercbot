import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Mercbot's "tap me" bubble (and a first room's line) is said from his cloud, in the free space beside it, never over the
// door row at the header's foot, his name, his computer, the ☰ or the chat (the owner, 21 Dec 2026: it was drawn over the
// doors' names). It is placed from the cloud's own spot, so wherever a size puts the cloud the bubble goes with it.
const SOURCE = readFileSync(new URL("../../src/components/mercbot/MercbotAmazingHeader.vue", import.meta.url), "utf8");
const rule = (selector) => new RegExp(`\\n${selector.replace(/[.]/gu, "\\.")} \\{([^}]*)\\}`, "u").exec(SOURCE)?.[1] || "";

describe("Mercbot's hint bubble", () => {
  it("hangs from his cloud's spot, never from the header's foot where the doors are", () => {
    const hint = rule(".mb-amazing__hint");
    const spot = rule(".mb-amazing__spot");
    expect({
      footed: /\bbottom:/u.test(hint),
      fromSpot: ["--mb-spot-x", "--mb-spot-y", "--mb-spot-s"].every((name) => hint.includes(`var(${name})`)),
      spotFromSame: /transform: translate\(var\(--mb-spot-x\), var\(--mb-spot-y\)\) scale\(var\(--mb-spot-s\)\);/u.test(spot)
    }).toEqual({ footed: false, fromSpot: true, spotFromSame: true });
  });
});
