import { readFileSync } from "node:fs";
import { parse } from "@vue/compiler-sfc";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pressMoved } from "../../src/components/mercbot/appDrag.js";
import MercbotAppSwitcher from "../../src/components/mercbot/MercbotAppSwitcher.vue";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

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
    expect(pressMoved({ computer: true, pointerType: "touch", dragging: false, from, to: at(2) }), "a computer's touch screen holds too").toBe("wait");
  });
});

describe("the bar's buttons", () => {
  // A finger swipes along a bar of many apps: the buttons leave the browser its pan (a mouse's drag needs no touch-action).
  // The rules of the bar's own styles that reach an app's button as the bar draws it (by its classes): there are some, and
  // none takes the finger's pan.
  it("leave a finger free to scroll the bar", async () => {
    const app = { slug: "pets", name: "Pet care", icon: "pets", color: "teal", picture: "", path: "/apps/pets" };
    const { html } = await rendered(MercbotAppSwitcher, { apps: [app], active: "", live: ["pets"], homeBase: "/w/home" });
    const button = /<button[^>]*data-testid="switcher-pets"[^>]*>/u.exec(html)?.[0] ?? "";
    const classes = (/class="([^"]*)"/u.exec(button)?.[1] ?? "").split(" ").filter(Boolean);
    const source = readFileSync(new URL("../../src/components/mercbot/MercbotAppSwitcher.vue", import.meta.url), "utf8");
    const css = parse(source).descriptor.styles.map((style) => style.content).join("\n").replace(/\/\*[\s\S]*?\*\//gu, "");
    const reaching = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
      .filter(([, selectors]) => selectors.split(",").some((selector) => classes.some((name) => new RegExp(`\\.${name}(?![\\w-])(?![^\\s]*\\s)`, "u").test(selector.trim()))))
      .map(([, selectors, body]) => [selectors.trim(), body]);
    // The button's own rule, by the first of its classes (the bar's item), is among them.
    expect(reaching.map(([selector]) => selector)).toContain(`.${classes[0] ?? "(no button)"}`);
    expect(reaching.filter(([, body]) => /touch-action/u.test(body))).toEqual([]);
  });
});

// A finger's press and hold opens the app's menu after 500 ms; a bar gone before then (the home closed, the page left)
// opens nothing and tells no one: its hold ends with it (Review pass, 2026-12-11).
describe("a press and hold on a bar that goes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends its hold as the bar goes: no menu, no let-go after", () => {
    vi.useFakeTimers({ now: 0 });
    vi.stubGlobal("window", { location: { origin: "https://mercbot.test" }, addEventListener() {}, removeEventListener() {} });
    const letGo = [];
    const app = { slug: "pets", name: "Pet care", icon: "pets", color: "teal", picture: "", path: "/apps/pets" };
    const bar = bareMount(MercbotAppSwitcher, { apps: [app], active: "", live: ["pets"], homeBase: "/w/home", "onLet-go": (slug) => letGo.push(slug) });
    bar.setup.pressDown(app, { button: 0, pointerType: "touch", clientX: 10, clientY: 10, currentTarget: {} });
    vi.advanceTimersByTime(499);
    const { setup } = bar;
    bar.unmount();
    vi.advanceTimersByTime(1000);
    expect([letGo, setup.appMenu.open, vi.getTimerCount()]).toEqual([[], false, 0]);
  });

  it("opens its menu after 500 ms while the bar is there", () => {
    vi.useFakeTimers({ now: 0 });
    vi.stubGlobal("window", { location: { origin: "https://mercbot.test" }, addEventListener() {}, removeEventListener() {} });
    const letGo = [];
    const app = { slug: "pets", name: "Pet care", icon: "pets", color: "teal", picture: "", path: "/apps/pets" };
    const bar = bareMount(MercbotAppSwitcher, { apps: [app], active: "", live: ["pets"], homeBase: "/w/home", "onLet-go": (slug) => letGo.push(slug) });
    bar.setup.pressDown(app, { button: 0, pointerType: "touch", clientX: 10, clientY: 10, currentTarget: {} });
    vi.advanceTimersByTime(500);
    expect([letGo, bar.setup.appMenu.open, bar.setup.appMenu.app.slug]).toEqual([["pets"], true, "pets"]);
    bar.unmount();
  });
});
