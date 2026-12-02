import { readFileSync } from "node:fs";
import { parse } from "@vue/compiler-sfc";
import { describe, expect, it } from "vitest";
import { pressMoved } from "../../src/components/mercbot/appDrag.js";

// A press on an app's icon in the bar (D-202): on a computer a mouse or pen drags it beside the chats once it has moved
// 8 px; on a phone a finger's press and hold opens its menu, and only a real move (a swipe along the bar) ends the hold.
const from = { x: 100, y: 100 };
const at = (dx, dy = 0) => ({ clientX: 100 + dx, clientY: 100 + dy });

describe("a press on an app in the bar, moving", () => {
  it("drags on a computer once it has moved far enough, and goes on dragging", () => {
    expect(pressMoved({ computer: true, pointerType: "mouse", dragging: false, from, to: at(3) })).toBe("wait");
    expect(pressMoved({ computer: true, pointerType: "mouse", dragging: false, from, to: at(12) })).toBe("drag");
    expect(pressMoved({ computer: true, pointerType: "pen", dragging: true, from, to: at(1) })).toBe("drag");
  });

  it("keeps a finger's press and hold through a tremble, and ends it on a real move", () => {
    expect(pressMoved({ computer: false, pointerType: "touch", dragging: false, from, to: at(2, 1) })).toBe("wait");
    expect(pressMoved({ computer: false, pointerType: "touch", dragging: false, from, to: at(30) })).toBe("cancel-hold");
    expect(pressMoved({ computer: true, pointerType: "touch", dragging: false, from, to: at(2) })).toBe("wait", "a computer's touch screen holds too");
  });
});

describe("the bar's buttons", () => {
  // A finger swipes along a bar of many apps: the buttons leave the browser its pan (a mouse's drag needs no touch-action).
  it("leave a finger free to scroll the bar", () => {
    const source = readFileSync(new URL("../../src/components/mercbot/MercbotAppSwitcher.vue", import.meta.url), "utf8");
    const css = parse(source).descriptor.styles.map((style) => style.content).join("\n");
    const item = /\.mb-switcher__item \{([^}]*)\}/u.exec(css)?.[1] || "";
    expect(item).not.toMatch(/touch-action/u);
  });
});
