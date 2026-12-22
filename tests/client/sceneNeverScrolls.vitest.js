import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A room's picture (MercbotRoomScene.vue) is a fixed frame: what sticks out of it is cut off, and nothing ever scrolls
// it. Clipped by `overflow: hidden` it was still a box that scrolls: a thing focused or brought into view inside it
// scrolled it by the few pixels a figure sticks out at its foot, the whole picture shifting up, and the scroll closed the
// open peek of the thing it moved (MercbotPeek.vue: the page scrolling the thing away closes it), the "+"'s Invite
// someone gone before its Invite was pressed. `overflow: clip` cuts off the same, and makes no box that scrolls.
const SOURCE = readFileSync(new URL("../../src/components/mercbot/MercbotRoomScene.vue", import.meta.url), "utf8");
const rule = (selector) => new RegExp(`\\n${selector.replace(/[.]/gu, "\\.")} \\{([^}]*)\\}`, "u").exec(SOURCE)?.[1] || "";

describe("a room's picture", () => {
  it("cuts off what sticks out of it without being a box that scrolls", () => {
    expect(/\boverflow: ([a-z]+);/u.exec(rule(".mb-scene"))?.[1]).toBe("clip");
  });
});
