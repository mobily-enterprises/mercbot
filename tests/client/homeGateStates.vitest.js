import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { RouterLinkAnchor } from "./routerLinkAnchor.js";
import { nextTurn } from "./settle.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A home's gate (src/pages/w/[workspaceSlug].vue, D-36) beyond a home that's the person's: a read of the homes that failed
// says so, with Try again, which reads them afresh; a copy with invitations tells someone at a home that isn't theirs to
// ask to be invited; and Ctrl+[ does what the shell's Up arrow does (D-64), or a page's own close (D-106), never while a
// dialog or menu is open or where there's nothing to go up to. The homes route, the router and the shell's navigation are
// stand-ins: the route fails while `stand.failures` is above 0, else answers `stand.homes`; the window and the document
// are stand-ins that keep the page's key listener and say whether an overlay is open.
const stand = vi.hoisted(() => ({
  homes: [], failures: 0, reads: [], current: [], pills: [], canGoUp: true, ups: 0, pageClose: null, overlay: false, listeners: []
}));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "you" }, query: {} }), RouterView: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// The person said where they are (countryAsk.vitest.js asks those who haven't).
vi.mock("../../src/components/mercbot/countryStep.js", () => ({ readCountry: async () => "AU" }));
vi.mock("@jskit-ai/shell-web/client/navigation/useShellNavigation", () => ({
  useShellNavigation: () => ({
    canGoUp: { get value() { return stand.canGoUp; } },
    up: () => { stand.ups += 1; }
  }),
  useShellNavigationRuntime: () => ({ pageClose: { get value() { return stand.pageClose; } } })
}));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: (slug) => stand.current.push(slug), rememberHome: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({
  useHomes: () => ({
    homes: { get value() { return stand.homes; } },
    async load(options) {
      stand.reads.push(options);
      if (stand.failures > 0) {
        stand.failures -= 1;
        throw Object.assign(new Error("Network request failed."), { status: 0 });
      }
      return stand.homes;
    }
  })
}));
const { config } = await import("../../config/public.js");
const { default: HomeGate } = await import("../../src/pages/w/[workspaceSlug].vue");

const YOU = { id: "1", slug: "you", name: "You" };
const ROSSI = { id: "2", slug: "rossi", name: "Rossi" };

afterEach(() => {
  Object.assign(stand, { homes: [], failures: 0, reads: [], current: [], pills: [], canGoUp: true, ups: 0, pageClose: null, overlay: false, listeners: [] });
});

/** The gate at /w/you once its read of the homes is done: its words. Each pill it draws is kept in `stand.pills`. */
async function settled() {
  const { text, drawn } = await renderedWithPresses(HomeGate, {}, { drive: () => nextTurn(), components: { RouterLink: RouterLinkAnchor }, vuetify: false });
  stand.pills.push(...drawn.filter((each) => each.name === "MercbotPill").map((each) => each.given));
  return text;
}

describe("a home's gate when the homes can't be read", () => {
  it("says Mercbot couldn't load your homes, with Try again", async () => {
    Object.assign(stand, { homes: [YOU], failures: 1 });
    expect([await settled(), stand.current]).toEqual(["Your homes didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again", []]);
  });

  it("reads the homes afresh on Try again, and opens the home once it's among them", async () => {
    Object.assign(stand, { homes: [YOU], failures: 1 });
    await settled();
    const [tryAgain] = stand.pills;
    await tryAgain.onClick();
    expect([stand.reads, stand.current]).toEqual([[{ fresh: false }, { fresh: true }], ["you"]]);
  });
});

describe("a home that isn't one of the person's, in a copy with invitations", () => {
  it("says to ask someone in it for an invitation, or go back to a home they're in, and offers their homes", async () => {
    stand.homes = [ROSSI];
    config.workspaceInvitations.enabled = true;
    try {
      expect(await settled()).toBe("This home isn't one of yours Ask someone in it to invite you, or go back to a home you're in. R Rossi");
    } finally {
      config.workspaceInvitations.enabled = false;
    }
  });
});

describe("Ctrl+[ in a home", () => {
  /** Ctrl+[ pressed in the gate at /w/you: whether the browser's own handling of it was stopped. */
  async function pressed() {
    vi.stubGlobal("window", {
      addEventListener: (type, listener) => stand.listeners.push([type, listener]),
      removeEventListener: (type, listener) => { stand.listeners = stand.listeners.filter(([, kept]) => kept !== listener); }
    });
    vi.stubGlobal("document", { querySelector: (selector) => (stand.overlay && selector === ".v-overlay--active" ? {} : null) });
    stand.homes = [YOU];
    const gate = bareMount(HomeGate);
    await nextTurn();
    let stopped = false;
    for (const [type, listener] of stand.listeners) {
      if (type === "keydown") listener({ code: "BracketLeft", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, preventDefault: () => { stopped = true; } });
    }
    gate.unmount();
    return stopped;
  }

  it("goes up, as the shell's Up arrow does", async () => {
    expect([await pressed(), stand.ups]).toEqual([true, 1]);
  });

  it("runs the page's own close instead of going up, on a page that has one", async () => {
    let closed = 0;
    stand.pageClose = { close: () => { closed += 1; } };
    expect([await pressed(), closed, stand.ups]).toEqual([true, 1, 0]);
  });

  it("does nothing while a dialog or menu is open", async () => {
    stand.overlay = true;
    expect([await pressed(), stand.ups]).toEqual([false, 0]);
  });

  it("does nothing where there's nothing to go up to", async () => {
    stand.canGoUp = false;
    expect([await pressed(), stand.ups]).toEqual([false, 0]);
  });

  it("stops listening once the home is left", async () => {
    await pressed();
    expect(stand.listeners).toEqual([]);
  });
});
