import { readFileSync } from "node:fs";
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { useComposerClearance } from "../../src/components/mercbot/composerClearance.js";

// The shell's action feedback (JSKIT's snackbar, ShellErrorHost) and the offline notice keep clear of what a person
// uses next. The snackbar sits at the window's foot, where an open chat's composer is: each chat panel publishes how far
// its composer's top edge is from the window's foot (`--mb-composer-clearance`, the highest composer counting), and
// Mercbot's stylesheet adds it to the room under a snackbar at the bottom. The rules are read from the stylesheets
// themselves: the client tests draw no styles, and have no DOM, so the window, the page's root and the composer are
// stand-ins.
const withoutComments = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
/** The declarations of the rule in `css` whose selector is exactly `selector`, as { property: value }. */
function rule(css, selector) {
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].find(([, selectors]) => selectors.split(",").map((part) => part.trim()).includes(selector));
  return Object.fromEntries((found?.[2] || "").split(";").map((line) => line.split(/:(.*)/su).slice(0, 2).map((part) => part.trim())).filter(([name]) => name));
}

describe("the shell's snackbar beside an open chat", () => {
  it("leaves the composer's clearance under it when it sits at the bottom", () => {
    const css = withoutComments("../../src/styles/mercbot.css");
    expect(rule(css, ".shell-error-host__snackbar.v-snackbar--bottom")).toEqual({
      "padding-bottom": "calc(var(--v-layout-bottom) + var(--mb-composer-clearance, 0px))"
    });
  });

  it("is lifted by the chat panel's own composer", () => {
    const panel = readFileSync(new URL("../../src/components/mercbot/MercbotChatPanel.vue", import.meta.url), "utf8");
    expect(panel).toContain("useComposerClearance(composerBox, panelBox);");
    expect(panel).toMatch(/<div v-else-if="writing" ref="composerBox" class="mb-composer"/u);
    expect(panel).toMatch(/<main ref="panelBox" class="mb-chat"/u);
  });
});

describe("a composer's clearance", () => {
  let property;
  let observers;
  let listeners;
  const box = (top) => ({ top, getBoundingClientRect() { return { top: this.top }; } });
  /** A chat panel with `composer` (a ref) mounted. */
  const panel = (composer) => bareMount({ setup() { useComposerClearance(composer, ref(box(0))); return {}; }, render: () => null });
  const resized = () => observers.forEach((observer) => observer.callback());

  beforeEach(() => {
    property = undefined;
    observers = [];
    listeners = new Set();
    vi.stubGlobal("window", {
      innerHeight: 800,
      addEventListener: (name, listener) => listeners.add(listener),
      removeEventListener: (name, listener) => listeners.delete(listener)
    });
    vi.stubGlobal("document", { documentElement: { style: {
      setProperty: (name, value) => { if (name === "--mb-composer-clearance") property = value; },
      removeProperty: (name) => { if (name === "--mb-composer-clearance") property = undefined; }
    } } });
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback) { this.callback = callback; this.watched = new Set(); observers.push(this); }
      observe(element) { this.watched.add(element); }
      unobserve(element) { this.watched.delete(element); }
      disconnect() { this.watched.clear(); }
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("is the distance from the composer's top edge to the window's foot", () => {
    const shown = panel(ref(box(728)));
    expect(property).toBe("72px");
    shown.unmount();
  });

  it("follows the composer as it grows", () => {
    const composer = box(728);
    const shown = panel(ref(composer));
    composer.top = 680;
    resized();
    expect(property).toBe("120px");
    shown.unmount();
  });

  it("follows the window as it is resized", () => {
    const shown = panel(ref(box(728)));
    window.innerHeight = 900;
    listeners.forEach((listener) => listener());
    expect(property).toBe("172px");
    shown.unmount();
  });

  it("is gone once the chat shows no composer, and when the panel goes", async () => {
    const composer = ref(box(728));
    const shown = panel(composer);
    composer.value = null;
    await Promise.resolve();
    expect(property).toBe(undefined);
    composer.value = box(700);
    await Promise.resolve();
    expect(property).toBe("100px");
    shown.unmount();
    expect(property).toBe(undefined);
    expect(listeners.size).toBe(0);
  });

  it("is the highest composer's while two chats show one, and the other's once that one goes", () => {
    const shell = panel(ref(box(728)));
    const app = panel(ref(box(600)));
    expect(property).toBe("200px");
    app.unmount();
    expect(property).toBe("72px");
    shell.unmount();
  });
});

describe("the offline notice", () => {
  it("is as wide as its words, up to the column's width less its margins, so a phone shows it in two lines, not three", () => {
    const css = withoutComments("../../src/components/mercbot/MercbotShell.css");
    expect(rule(css, ".mb-shell__offline")).toMatchObject({ width: "max-content", "max-width": "calc(100% - 32px)" });
  });
});
