import { nextTick, reactive, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// Your apps as bubbles (amazing mode, P8, plan item 24; decided 21 Dec: the home's pinned apps, the apps the person has
// open and their own drafts): which float and in what order, at most six then "more"; a tap opening the app the one way
// an app opens, on the stage, which grows out of the bubble and shrinks back into it; a long press for its card; "+" for
// BotApp Center; a sparkle for an update and Update all in the apps card; folding into one bubble while the person
// types. The home's apps are read once (readApps, stood in), the app opens through the shell's dock (stood in), and the
// card's own dialogs are stand-ins.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const home = vi.hoisted(() => ({ read: null, opened: [], updateRounds: [] }));
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({
  APPS_CHANGED: "mercbot:apps-changed",
  appsChanged: () => {},
  readApps: () => ({ asked: 1, answer: home.read })
}));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app, path) => home.opened.push([app.slug, path]) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (_error, fallback) => fallback,
  appsApi: { updateAll: async (tried) => home.updateRounds.shift()(tried) }
}));
const stub = vi.hoisted(() => async (name) => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ name, inheritAttrs: false, setup: () => () => h("div", { "data-stub": name }) }) };
});
for (const name of ["AppRenameDialog", "AppIconPicker", "AppUpdateDialog"]) vi.doMock(`../../src/components/apps/${name}.vue`, () => stub(name));

const { BUBBLES_SHOWN, HOLD_MS, ROW_GAP, appBubbles, isOwnDraft, rowLift, updateAllApps, updatedText, useDockLift } = await import("../../src/components/mercbot/appBubbles.js");
const { default: MercbotAppBubbles } = await import("../../src/components/mercbot/MercbotAppBubbles.vue");
const { useAmazingStage } = await import("../../src/components/mercbot/useAmazingStage.js");

const appOf = (slug, extra = {}) => ({ id: `a-${slug}`, slug, name: slug[0].toUpperCase() + slug.slice(1), icon: "apps", color: "#1565C0", kind: "app", liveVersionId: "v1", draftVersionId: null, ...extra });
const CALENDAR = appOf("calendar");
const SHOP = appOf("shop", { templateUpdate: { version: 3 } });
const STOCK = appOf("stock");
const MINE = appOf("menu", { liveVersionId: null, draftVersionId: "d1", madeByUserId: "7" });
const UNKNOWN = appOf("bookings", { liveVersionId: null, draftVersionId: "d2" });
const ANNAS = appOf("rota", { liveVersionId: null, draftVersionId: "d3", madeByUserId: "8" });
const VIEW = appOf("sales", { kind: "view", liveVersionId: null, draftVersionId: "d4", madeByUserId: "7" });
const open = (...slugs) => slugs.map((slug) => ({ slug, name: slug }));
const slugs = (bubbles) => bubbles.map((bubble) => bubble.slug);

describe("which apps float as bubbles", () => {
  it("floats the pinned apps in their order, then the open ones as opened, then the person's own drafts", () => {
    const { shown, more } = appBubbles({
      apps: [CALENDAR, SHOP, STOCK, MINE, UNKNOWN, ANNAS, VIEW], pins: ["a-shop", "a-calendar"], open: open("stock", "calendar"), me: "7"
    });
    expect([slugs(shown), more]).toEqual([["shop", "calendar", "stock", "menu"], []]);
  });

  it("counts as the person's own draft only an app never published and made for them, never a view, someone else's or one whose maker isn't known", () => {
    expect([MINE, UNKNOWN, ANNAS, VIEW, CALENDAR, { ...CALENDAR, draftVersionId: "d9" }].map((app) => isOwnDraft(app, "7"))).toEqual([true, false, false, false, false, false]);
  });

  it("marks each bubble open (a ring), a draft (a dashed ring) or with an update (a sparkle), and says so in its name", () => {
    const { shown } = appBubbles({ apps: [SHOP, MINE], pins: ["a-shop"], open: open("shop"), active: "shop", me: "7" });
    expect(shown.map(({ slug, pinned, open: isOpen, active, draft, update, label }) => ({ slug, pinned, open: isOpen, active, draft, update, label }))).toEqual([
      { slug: "shop", pinned: true, open: true, active: true, draft: false, update: true, label: "Shop, open, has an update" },
      { slug: "menu", pinned: false, open: false, active: false, draft: true, update: false, label: "Menu, your draft" }
    ]);
  });

  it("floats an open app the home's list hasn't been read with yet, with the look it was opened with", () => {
    expect(appBubbles({ open: [{ slug: "new", name: "New one", icon: "star", color: "#2E7D32" }] }).shown.map(({ name, icon, color, open: isOpen }) => ({ name, icon, color, open: isOpen })))
      .toEqual([{ name: "New one", icon: "star", color: "#2E7D32", open: true }]);
  });

  it("floats at most six, the rest behind more, and always the one on show", () => {
    const apps = ["a", "b", "c", "d", "e", "f", "g", "h"].map((slug) => appOf(`${slug}pp`));
    const pins = apps.map((app) => app.id);
    const resting = appBubbles({ apps, pins });
    const showing = appBubbles({ apps, pins, open: open("hpp"), active: "hpp" });
    expect([BUBBLES_SHOWN, slugs(resting.shown), slugs(resting.more), slugs(showing.shown), slugs(showing.more)]).toEqual([
      6, ["app", "bpp", "cpp", "dpp", "epp", "fpp"], ["gpp", "hpp"], ["app", "bpp", "cpp", "dpp", "epp", "hpp"], ["fpp", "gpp"]
    ]);
  });
});

describe("Update all from the apps card", () => {
  it("asks again while apps are left, naming those tried, and says which couldn't be updated", async () => {
    const asked = [];
    const rounds = [
      { results: [{ slug: "shop", name: "Shop", updated: true }], remaining: 1 },
      { results: [{ slug: "stock", name: "Stock", updated: false, failed: true }], remaining: 0 }
    ];
    const answer = await updateAllApps(async (tried) => { asked.push(tried); return rounds.shift(); });
    expect([asked, answer, updatedText(answer)]).toEqual([
      [[], ["shop"]], { done: 1, stuck: ["Stock"] }, "1 app is on its new version. Not updated: Stock. Open each one's card to see why."
    ]);
  });
});

/** A dock as the shell's (useAppDock.js), recording what it was asked. */
function dockOf(apps = [], active = "") {
  const told = [];
  const state = reactive({ apps, active, beside: "" });
  const record = (name) => (...args) => told.push([name, ...args.map((arg) => (typeof arg === "object" ? arg?.slug : arg))]);
  return {
    told,
    dock: {
      state,
      press: record("press"),
      openApps: {
        show: record("show"), open: record("open"), beside: record("beside"), close: record("close"),
        letGo: record("letGo"), press: record("pressFrame"), keepKnown: () => {}
      }
    }
  };
}

/**
 * The bubbles drawn after the home's apps were read (with `answer`, by default `apps`, `pins` and `canManage`), and
 * whatever `drive` then did. With `read` false nothing is read before `drive`.
 */
async function bubbles({ apps = [CALENDAR, SHOP, MINE], pins = ["a-calendar"], opened = [], phone = false, canManage = true, answer = null, read = true, drive = () => {} } = {}) {
  home.read = answer || Promise.resolve({ apps, pins, canManage });
  const { dock, told } = dockOf(opened);
  const centred = [];
  const shown = await renderedWithPresses(MercbotAppBubbles, { dock, me: "7", phone, onCenter: () => centred.push("center") }, {
    drive: async (setup) => {
      if (read) await setup.load();
      await drive(setup);
    }
  });
  return { ...shown, told, centred };
}
/** A read of the home's apps that failed, its failure already seen to so it waits for the bubbles to read it. */
function failedRead() {
  const answer = Promise.reject(new Error("offline"));
  answer.catch(() => {});
  return answer;
}
// The buttons floating over the chat, before the cards (drawn in place here, open or not).
const labels = (html) => [...html.split("class=\"v-dialog\"")[0].matchAll(/<button[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);

describe("the bubbles", () => {
  afterEach(() => {
    home.opened = [];
    vi.useRealTimers();
    delete globalThis.Element;
  });

  it("floats each app as a bubble named with its marks, then the + for BotApp Center", async () => {
    const { html } = await bubbles({ opened: open("shop") });
    expect(labels(html)).toEqual(["Calendar", "Shop, open, has an update", "Menu, your draft", "More apps: BotApp Center"]);
  });

  it("shows only the + with a line saying where apps will float, while there are none", async () => {
    const { html, text } = await bubbles({ apps: [], pins: [] });
    expect([labels(html), text.includes("Your apps will float here")]).toEqual([["More apps: BotApp Center"], true]);
  });

  it("opens an app not open yet the one way an app opens, a draft at its draft, and shows an open one again", async () => {
    const { told } = await bubbles({
      opened: open("shop"),
      drive: (setup) => {
        const { shown } = setup.bubbles;
        shown.forEach((bubble) => setup.tap(bubble));
      }
    });
    expect([home.opened, told.filter(([name]) => name === "show")]).toEqual([[["calendar", ""], ["menu", "/apps/menu?version=draft"]], [["show", "shop"]]]);
  });

  it("opens an app's card on a long press, and not the app with the tap that ends it", async () => {
    vi.useFakeTimers();
    const { setup, drawn } = await bubbles({
      phone: true,
      drive: (state) => {
        const [calendar] = state.bubbles.shown;
        state.press(calendar, { button: 0, pointerType: "touch", clientX: 10, clientY: 10, currentTarget: {} });
        vi.advanceTimersByTime(HOLD_MS);
        state.tap(calendar);
      }
    });
    const card = drawn.find((each) => each.name === "MercbotAppCard");
    expect([setup.carded?.slug, card.props.bubble?.slug, home.opened]).toEqual(["calendar", "calendar", []]);
  });

  it("puts BotApp Center on the stage from the +", async () => {
    const { centred } = await bubbles({ drive: (setup) => setup.center() });
    expect(centred).toEqual(["center"]);
  });

  it("puts what doesn't float behind more, which opens the apps card with Update all", async () => {
    const apps = ["a", "b", "c", "d", "e", "f", "g"].map((slug) => appOf(`${slug}pp`, slug === "g" ? { templateUpdate: { version: 2 } } : {}));
    const { html, text } = await bubbles({ apps, pins: apps.map((app) => app.id), drive: (setup) => { setup.appsOpen = true; } });
    expect([labels(html).slice(5, 8), text.includes("Your apps"), text.includes("Update all"), text.includes("BotApp Center")]).toEqual([
      ["Fpp", "1 more apps", "More apps: BotApp Center"], true, true, true
    ]);
  });

  it("offers Update all only to the home's owners and admins", async () => {
    const { text } = await bubbles({ apps: [SHOP], pins: [], canManage: false, drive: (setup) => { setup.appsOpen = true; } });
    expect(text.includes("Update all")).toBe(false);
  });

  it("says in the apps card that the home's apps couldn't load, with Try again, and floats only the +", async () => {
    const { html } = await bubbles({ answer: failedRead(), drive: (setup) => { setup.appsOpen = true; } });
    expect([wordsIn(html, /role="alert"/u), labels(html)]).toEqual([["The home's apps couldn't load. Try again"], ["More apps: BotApp Center"]]);
  });

  it("floats the home's apps once Try again's read answers, the problem gone", async () => {
    const { html } = await bubbles({
      answer: failedRead(),
      drive: async (setup) => {
        home.read = Promise.resolve({ apps: [CALENDAR], pins: ["a-calendar"], canManage: true });
        await setup.load();
        setup.appsOpen = true;
      }
    });
    expect([wordsIn(html, /role="alert"/u), labels(html)]).toEqual([[], ["Calendar", "More apps: BotApp Center"]]);
  });

  it("floats the later read's apps when an earlier read answers after it", async () => {
    let earlier = null;
    const { html } = await bubbles({
      read: false,
      drive: async (setup) => {
        home.read = new Promise((resolve) => { earlier = resolve; });
        const first = setup.load();
        home.read = Promise.resolve({ apps: [STOCK], pins: ["a-stock"], canManage: true });
        await setup.load();
        earlier({ apps: [CALENDAR], pins: ["a-calendar"], canManage: true });
        await first;
      }
    });
    expect(labels(html)).toEqual(["Stock", "More apps: BotApp Center"]);
  });

  it("folds into one apps bubble on a phone while the composer has the focus (the keyboard is up)", async () => {
    globalThis.Element = class {};
    const composer = Object.assign(new globalThis.Element(), { closest: (selector) => (selector === ".mb-composer__input" ? composer : null) });
    const { html } = await bubbles({ phone: true, drive: (setup) => setup.focusMoved({ type: "focusin", target: composer }) });
    expect([html.includes("mb-bubbles--folded"), /<nav[^>]*inert/u.test(html), labels(html).at(-1)]).toEqual([true, true, "Your apps"]);
  });

  it("stays as it is on a computer while the composer has the focus, so Tab goes on from the composer to the bubbles", async () => {
    globalThis.Element = class {};
    const composer = Object.assign(new globalThis.Element(), { closest: (selector) => (selector === ".mb-composer__input" ? composer : null) });
    const { html } = await bubbles({ drive: (setup) => setup.focusMoved({ type: "focusin", target: composer }) });
    expect([html.includes("mb-bubbles--folded"), /<nav[^>]*inert/u.test(html), labels(html).at(-1)]).toEqual([false, false, "More apps: BotApp Center"]);
  });
});

describe("a phone's row of bubbles over the chat's dock", () => {
  afterEach(() => {
    delete globalThis.ResizeObserver;
    delete globalThis.window;
  });

  /** The row's box (its offsetParent, its foot at 844) holding the chat's dock (top at `top`), its sizes watched. */
  function page(top) {
    const watched = new Set();
    let resized = null;
    globalThis.ResizeObserver = class {
      constructor(callback) { resized = callback; }
      observe(element) { watched.add(element); }
      disconnect() { watched.clear(); }
    };
    globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };
    const dock = { top, getBoundingClientRect: () => ({ top: dock.top, bottom: 832 }) };
    const box = { getBoundingClientRect: () => ({ top: 0, bottom: 844 }), querySelector: (selector) => (selector === ".mb-chat__dock" ? dock : null) };
    return { dock, box, watched, resize: () => resized?.([]) };
  }

  it("sits just above the dock's top, a notice over the composer included, never at a fixed height over the composer", () => {
    expect([rowLift({ bottom: 844 }, { top: 760 }), rowLift({ bottom: 844 }, { top: 664 })]).toEqual([84 + ROW_GAP, 180 + ROW_GAP]);
  });

  it("follows the dock as it grows with a notice, on a phone only", async () => {
    const { dock, box, watched, resize } = page(760);
    const phone = ref(true);
    const host = bareMount({
      setup: () => {
        const row = ref({ offsetParent: box });
        return { lift: useDockLift(row, () => phone.value) };
      },
      render: () => null
    });
    const resting = host.setup.lift;
    dock.top = 664;
    resize();
    const withNotice = host.setup.lift;
    phone.value = false;
    await nextTick();
    expect([resting, withNotice, host.setup.lift, watched.has(dock)]).toEqual([84 + ROW_GAP, 180 + ROW_GAP, null, false]);
    host.unmount();
  });
});

describe("an app opened from its bubble, on the stage", () => {
  let host;
  afterEach(() => {
    host?.unmount();
    delete globalThis.document;
    delete globalThis.Element;
  });

  function mountStage() {
    const listeners = {};
    globalThis.Element = class {};
    globalThis.document = { addEventListener: (type, listener) => { listeners[type] = listener; }, removeEventListener: () => {} };
    const shown = ref(null);
    const calls = [];
    const app = { shown: () => shown.value, hide: () => { calls.push("hide"); shown.value = null; } };
    host = bareMount({
      setup: () => useAmazingStage({
        amazing: ref(true), chats: ref([]), currentChatId: () => "1", page: ref(null), closePage: () => {}, live: ref(null), minimiseLive: () => {},
        draft: ref(""), focusComposer: () => {}, appShown: () => shown.value?.slug || "", app
      }),
      render: () => null
    });
    const bubble = Object.assign(new globalThis.Element(), { closest: () => bubble, getBoundingClientRect: () => ({ left: 1180, top: 600, width: 52, height: 52 }) });
    return { stage: host.setup, shown, calls, tapBubble: () => listeners.click({ target: bubble }) };
  }

  it("grows out of the bubble tapped, named as the app, and is put away by hiding the app, still open", async () => {
    const { stage, shown, calls, tapBubble } = mountStage();
    tapBubble();
    shown.value = { slug: "shop", name: "Shop" };
    const out = stage.stage;
    await nextTick();
    await nextTick();
    const staged = stage.appsStaged;
    stage.putAway();
    expect([out, staged, calls, stage.stage.open]).toEqual([
      { open: true, screen: { kind: "app", title: "Shop", key: "app:shop" }, from: { left: 1180, top: 600, width: 52, height: 52 }, entry: true }, true, ["hide"], false
    ]);
  });
});
