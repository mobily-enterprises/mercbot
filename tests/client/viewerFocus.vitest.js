import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The full-screen viewers (a file shown large, a screenshot shown large) are dialogs that keep the keyboard
// (useViewerFocus.js): focus moves into one as it opens, Tab and Shift+Tab go round what's in it, and focus goes back to
// what opened it as it closes. There's no DOM here: a viewer is a stand-in element holding stand-in controls that take
// focus, and the page's focus is a stand-in document's.
const page = { activeElement: null };
let keyListeners = [];

/** A stand-in element that takes focus; a viewer's component's element is the controls Tab reaches in it. */
const control = (name) => ({ name, isConnected: true, focus() { page.activeElement = this; } });
const viewerOf = (controls) => ({ querySelectorAll: () => controls });

/** Tab (or Shift+Tab) pressed on the page; whether the viewer took it. */
function tab(shiftKey = false) {
  const event = { key: "Tab", shiftKey, preventDefault: vi.fn() };
  keyListeners.forEach((listener) => listener(event));
  return event.preventDefault.mock.calls.length > 0;
}

beforeEach(() => {
  keyListeners = [];
  page.activeElement = null;
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", {
    addEventListener: (type, listener) => { if (type === "keydown") keyListeners.push(listener); },
    removeEventListener: (type, listener) => { keyListeners = keyListeners.filter((kept) => kept !== listener); }
  });
});
afterEach(() => vi.unstubAllGlobals());

// Which viewers keep their focus so, each with its root component (rendered only in a browser: the tests render none).
const used = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/useViewerFocus.js", () => ({ useViewerFocus: (root) => used.push(root) }));
const { useViewerFocus } = await vi.importActual("../../src/components/mercbot/useViewerFocus.js");
const { default: MercbotLightbox } = await import("../../src/components/mercbot/MercbotLightbox.vue");
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");

/** A viewer with `controls`, opened from a button on the page that has focus. */
function open(controls) {
  const opener = control("opener");
  opener.focus();
  const viewer = bareMount({ setup: () => useViewerFocus(ref({ $el: viewerOf(controls) })), render: () => null });
  return { opener, close: viewer.unmount };
}

describe("a full-screen viewer's focus", () => {
  it("moves to its first control as it opens", () => {
    const download = control("Download");
    const viewer = open([download, control("Close")]);
    expect(page.activeElement).toBe(download);
    viewer.close();
  });

  it("goes round inside it on Tab and Shift+Tab, from its last control to its first and back", () => {
    const [download, close] = [control("Download"), control("Close")];
    const viewer = open([download, close]);
    expect([tab(), page.activeElement?.name], "Tab on Download goes on to Close as the browser takes it").toEqual([false, "Download"]);
    close.focus();
    expect([tab(), page.activeElement?.name]).toEqual([true, "Download"]);
    expect([tab(true), page.activeElement?.name]).toEqual([true, "Close"]);
    viewer.close();
  });

  it("brings Tab back inside from the page under it", () => {
    const [download, close] = [control("Download"), control("Close")];
    const viewer = open([download, close]);
    control("under").focus();
    expect([tab(), page.activeElement?.name]).toEqual([true, "Download"]);
    control("under").focus();
    expect([tab(true), page.activeElement?.name]).toEqual([true, "Close"]);
    viewer.close();
  });

  it("goes back to what opened it as it closes, and Tab is the page's again", () => {
    const viewer = open([control("Download"), control("Close")]);
    expect(page.activeElement?.name).toBe("Download");
    viewer.close();
    expect([page.activeElement?.name, keyListeners.length]).toEqual(["opener", 0]);
  });
});

// Each viewer keeps its focus so: the screenshot's and the file's, each with its own element.
describe("the viewers", () => {
  it("each keep the keyboard with them", () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    used.length = 0;
    bareMount(MercbotLightbox, { src: "/shot.jpg" }).unmount();
    bareMount(MercbotFileViewer, { chatId: "5", file: { path: "/files/chat/report.pdf", name: "report.pdf" } }).unmount();
    expect(used.map((root) => "value" in root)).toEqual([true, true]);
  });
});

// A view opened large (MercbotViewViewer) is a viewer too: it keeps the keyboard with it, and its close is a 48px target
// while it looks the 32px circle it is.
describe("a view opened large", () => {
  it("keeps the keyboard with it, on its own element", async () => {
    vi.doMock("../../src/components/apps/ViewSurface.vue", () => ({ default: { render: () => null } }));
    vi.doMock("../../src/components/apps/ViewActions.vue", () => ({ default: { render: () => null } }));
    const { default: MercbotViewViewer } = await import("../../src/components/apps/MercbotViewViewer.vue");
    used.length = 0;
    bareMount(MercbotViewViewer, { slug: "weekly", title: "Weekly" }).unmount();
    expect(used.map((root) => "value" in root)).toEqual([true]);
  });

  it("has a close that takes a touch 48px across, centred on its 32px circle", async () => {
    const { parse } = await import("@vue/compiler-sfc");
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../../src/components/apps/MercbotViewViewer.vue", import.meta.url), "utf8");
    const css = parse(source).descriptor.styles.map((style) => style.content).join("\n");
    const rule = (selector) => {
      const body = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].find(([, selectors]) => selectors.replace(/\/\*[\s\S]*?\*\//gu, "").trim() === selector)?.[2] ?? "";
      return Object.fromEntries(body.split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name, value]) => name && value));
    };
    expect(rule(".mb-view-viewer__close")).toMatchObject({ position: "relative", width: "32px", height: "32px" });
    expect(rule(".mb-view-viewer__close::before")).toEqual({ content: '""', position: "absolute", inset: "-8px" });
  });
});
