import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactive, ref } from "vue";
import { notifyNudge } from "../../src/components/mercbot/notifyNudge.js";
import { MERCBOT_CHAT_KEY } from "../../src/components/mercbot/shellChat.js";
import { blockingModal, useModalOpen } from "../../src/components/mercbot/tour/tourModals.js";
import { bareMount, bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// The tour in the shell, for the windows a first open shows before it: the tours route says "welcome", the home has no
// apps, the address is the home's own, and the overlay the tour draws is left out (MercbotTourOverlay's own tests draw it).
const server = vi.hoisted(() => ({ asks: 0 }));
vi.mock("../../src/components/mercbot/tour/appsTourApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  appsTourApi: {
    state: async () => {
      server.asks += 1;
      return { show: "welcome" };
    },
    seen: async () => ({ show: null })
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: { list: async () => ({ apps: [], pins: [] }), records: async () => ({ records: [], total: 0 }) }
}));
vi.mock("../../src/components/mercbot/tour/MercbotTourOverlay.vue", () => ({ default: { render: () => null } }));
vi.mock("vue-router", () => ({
  useRoute: () => reactive({ query: {}, params: { workspaceSlug: "you" } }),
  useRouter: () => ({ replace: () => {}, push: () => {} })
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { default: MercbotAppsTour } = await import("../../src/components/mercbot/tour/MercbotAppsTour.vue");

// Which of the page's dialogs pause the apps tour (D-278): a modal one that shows (an open `aria-modal="true"` dialog:
// Vuetify's dialogs, and any dialog of a copy built on Mercbot, with no part of the tour's own), unless it is the tour's
// own card, a surface the tour works over (`data-tour-surface`), or holds the control the tour's card points at. The
// page is a stand-in with the dialogs the test lays out.

/** A stand-in element: `classes`, whether it shows, what it sits inside (`inside`), what it holds (`holds`). */
function element({ classes = [], shows = true, inside = [], holds = [] } = {}) {
  return {
    classList: { contains: (name) => classes.includes(name) },
    getClientRects: () => (shows ? [{}] : []),
    closest: (selector) => (selector.split(",").map((part) => part.trim()).some((part) => inside.includes(part)) ? {} : null),
    contains: (other) => holds.includes(other)
  };
}
const page = (modals) => ({ querySelectorAll: (selector) => (selector === "[aria-modal=\"true\"]" ? modals : []) });

describe("the dialogs that pause the apps tour", () => {
  it("pauses it for an open modal dialog", () => {
    expect(blockingModal(page([element({ classes: ["v-overlay", "v-dialog", "v-overlay--active"] })]), null)).toBe(true);
  });

  it("pauses it for a modal dialog that isn't Vuetify's", () => {
    expect(blockingModal(page([element()]), null)).toBe(true);
  });

  it("doesn't for a dialog closing (Vuetify's overlay no longer active)", () => {
    expect(blockingModal(page([element({ classes: ["v-overlay", "v-dialog"] })]), null)).toBe(false);
  });

  it("doesn't for a dialog that doesn't show", () => {
    expect(blockingModal(page([element({ shows: false })]), null)).toBe(false);
  });

  it("doesn't for the tour's own card", () => {
    expect(blockingModal(page([element({ inside: ["[data-tour-overlay]"] })]), null)).toBe(false);
  });

  it("doesn't for a surface the tour works over", () => {
    expect(blockingModal(page([element({ inside: ["[data-tour-surface]"] })]), null)).toBe(false);
  });

  it("doesn't for a dialog holding the control the card points at, such as an app's window", () => {
    const anchor = {};
    expect(blockingModal(page([element({ holds: [anchor] })]), anchor)).toBe(false);
  });

  it("does for another dialog open beside the one holding the control", () => {
    const anchor = {};
    expect(blockingModal(page([element({ holds: [anchor] }), element()]), anchor)).toBe(true);
  });
});

// What the apps tour follows of the page to know a dialog holds it: nothing while no tour runs, so an idle page (its bot
// faces glancing, D-44) pays nothing for it; while one runs, dialogs coming and going anywhere, an element made modal,
// and each modal dialog's own class, style and hidden, never another element's. The page and its MutationObserver are
// stand-ins that record what is observed.
describe("what the apps tour follows of the page", () => {

  function page() {
    const body = { tag: "body" };
    const seen = { made: 0, observed: [], disconnected: 0, callbacks: [], modals: [] };
    vi.stubGlobal("document", {
      body,
      querySelector: (selector) => (selector === "[aria-modal=\"true\"]" ? seen.modals[0] || null : null),
      querySelectorAll: (selector) => (selector === "[aria-modal=\"true\"]" ? seen.modals : [])
    });
    vi.stubGlobal("MutationObserver", class {
      constructor(callback) {
        seen.made += 1;
        seen.callbacks.push(callback);
      }

      observe(target, options) {
        seen.observed.push([target === body ? "body" : "dialog", options]);
      }

      disconnect() {
        seen.disconnected += 1;
        seen.observed = [];
      }
    });
    const running = ref(false);
    const mounted = bareMount({ setup: () => ({ open: useModalOpen(() => [], () => running.value) }), render: () => null });
    const changed = async () => {
      seen.callbacks.at(-1)([]);
      await Promise.resolve();
    };
    return { seen, running, open: () => mounted.setup.open, changed, unmount: mounted.unmount };
  }

  it("follows nothing while no tour runs", async () => {
    const { seen, open, unmount } = page();
    await Promise.resolve();
    expect([seen.made, seen.observed, open()]).toEqual([0, [], false]);
    unmount();
  });

  it("while a tour runs, follows dialogs coming and going and elements made modal, and only the modal dialogs' own class, style and hidden", () => {
    const { seen, running, open, unmount } = page();
    seen.modals = [element({ classes: ["v-overlay", "v-dialog", "v-overlay--active"] })];
    running.value = true;
    expect(seen.observed).toEqual([
      ["body", { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-modal"] }],
      ["dialog", { attributes: true, attributeFilter: ["class", "style", "hidden"] }]
    ]);
    expect(open(), "read at once as the tour starts").toBe(true);
    unmount();
  });

  it("while a tour runs, says a dialog holds the page as one opens, and no longer once it closes", async () => {
    const { seen, running, open, changed, unmount } = page();
    running.value = true;
    expect(open()).toBe(false);
    seen.modals = [element()];
    await changed();
    expect([open(), seen.observed.length], "the page, and the dialog now open").toEqual([true, 2]);
    seen.modals = [];
    await changed();
    expect([open(), seen.observed.length]).toEqual([false, 1]);
    unmount();
  });

  it("follows nothing more once the tour ends", () => {
    const { seen, running, open, unmount } = page();
    seen.modals = [element()];
    running.value = true;
    running.value = false;
    expect([seen.observed, open()]).toEqual([[], false]);
    unmount();
  });
});

// A new home's first open shows one window at a time: a dialog a part of the shell holds the page with (shellChat.js
// held), then the notifications question (notifyNudge.asking), and the apps tour only once they've gone. The page has no
// dialog of its own, and its MutationObserver is a stand-in.
describe("the apps tour on a first open", () => {
  let homes = 0;
  beforeEach(() => {
    server.asks = 0;
    vi.stubGlobal("document", { body: {}, querySelector: () => null, querySelectorAll: () => [] });
    vi.stubGlobal("MutationObserver", class {
      observe() {}

      disconnect() {}
    });
  });
  afterEach(() => {
    notifyNudge.asking = false;
    vi.unstubAllGlobals();
  });

  function mount({ held = false } = {}) {
    const holding = ref(held);
    const props = { home: `first-${(homes += 1)}`, phone: false, welcomeStep: "", chat: null, messages: [], me: "u1", bots: [] };
    const mounted = bareMountChild(MercbotAppsTour, () => props, { [MERCBOT_CHAT_KEY]: { held: () => holding.value } });
    return { holding, drawn: () => mounted.state().drawn, unmount: mounted.unmount };
  }

  it("isn't asked for while a part of the shell holds the page with its dialog, and shows once that closes", async () => {
    const { holding, drawn, unmount } = mount({ held: true });
    await promiseSteps();
    expect([server.asks, drawn()]).toEqual([0, false]);
    holding.value = false;
    await promiseSteps();
    expect([server.asks, drawn()]).toEqual([1, true]);
    unmount();
  });

  it("isn't asked for while the notifications question shows, and shows once it's answered", async () => {
    notifyNudge.asking = true;
    const { drawn, unmount } = mount();
    await promiseSteps();
    expect([server.asks, drawn()]).toEqual([0, false]);
    notifyNudge.asking = false;
    await promiseSteps();
    expect([server.asks, drawn()]).toEqual([1, true]);
    unmount();
  });

  it("waits for a window that opened while the server answered, and shows once it has gone", async () => {
    const { holding, drawn, unmount } = mount();
    holding.value = true;
    await promiseSteps();
    expect([server.asks, drawn()]).toEqual([1, false]);
    holding.value = false;
    await promiseSteps();
    expect([server.asks, drawn()]).toEqual([2, true]);
    unmount();
  });
});
