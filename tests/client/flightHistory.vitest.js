import { describe, expect, it, vi } from "vitest";
import { createLayerStack, holdFlight, NO_LAYER_HISTORY, routerLayerHistory, seedDeepEntry } from "../../src/components/mercbot/layerStack.js";

// Where Back goes (amazing mode, plan-review gap 2): a page opened straight on another chat (a notification, a link)
// has Mercbot's chat put under it, so Back lands there rather than leaving; Back or Escape during a flight reverses it
// from where it is; and a layer's entry is the router's, another view of the same page. The router, the page and a
// flight are stand-ins.

/** A router on `fullPath`: each push and replace noted, run through its hooks a moment later, as the router does. */
function standInRouter({ path = "/home/acme", query = { chat: "9" }, hash = "" } = {}) {
  const calls = [];
  const before = [];
  const after = [];
  const location = (to) => ({ path: to.path, query: to.query, hash: to.hash, fullPath: `${to.path}?chat=${to.query.chat}${to.hash}` });
  const router = {
    calls,
    currentRoute: { value: location({ path, query, hash }) },
    beforeEach: (hook) => before.push(hook) && (() => {}),
    afterEach: (hook) => after.push(hook) && (() => {}),
    async navigate(kind, to) {
      calls.push([kind, to]);
      for (const hook of before) hook();
      await Promise.resolve();
      router.currentRoute.value = location({ ...router.currentRoute.value, ...to });
      for (const hook of after) hook();
    },
    push: (to) => router.navigate("push", to),
    replace: (to) => router.navigate("replace", to)
  };
  return router;
}

const settle = () => new Promise((resolve) => setTimeout(resolve));
const OPENED = { back: null, current: "/home/acme?chat=9", forward: null, position: 0, replaced: true, scroll: null };

describe("a page opened straight on another chat", () => {
  // The entry it's on is marked with Mercbot's chat behind it, the chat shown written again over it: the router never
  // shows his chat to put it there (the browser walk, 22 Dec); Back onto the marked entry shows it (layerSeedBehind).
  it("has Mercbot's chat put under it, so Back lands there", async () => {
    const router = standInRouter();
    const seeded = seedDeepEntry(router, { ...OPENED }, { query: { chat: "3" } });
    await settle();
    expect([seeded, router.calls]).toEqual([true, [
      ["replace", { path: "/home/acme", query: { chat: "9" }, hash: "", force: true, state: { mbSeeded: true, mbOwnBehind: { query: { chat: "3" } }, mbLayer: 0 } }],
      ["push", { path: "/home/acme", query: { chat: "9" }, hash: "", force: true, state: { mbSeeded: true } }]
    ]]);
  });

  it("is left as it is where the tab has history behind it", async () => {
    const router = standInRouter();
    const seeded = seedDeepEntry(router, { ...OPENED, back: "/home/acme?chat=3" }, { query: { chat: "3" } });
    await settle();
    expect([seeded, router.calls]).toEqual([false, []]);
  });

  it("is seeded once, not again as it reloads", () => {
    const router = standInRouter();
    expect(seedDeepEntry(router, { ...OPENED, mbSeeded: true }, { query: { chat: "3" } })).toBe(false);
  });
});

/** A flight playing: reversed where asked, letting its listeners know as it ends. */
function playingFlight() {
  const ends = [];
  return {
    reverse: vi.fn(),
    addEventListener: (_name, listener) => ends.push(listener),
    end: () => ends.forEach((listener) => listener())
  };
}

describe("Back during a flight", () => {
  it("reverses the flight from where it is", () => {
    const stack = createLayerStack({ history: NO_LAYER_HISTORY });
    const flight = playingFlight();
    holdFlight(stack, flight);
    stack.popped(0);
    expect(flight.reverse.mock.calls.length).toBe(1);
  });

  it("closes a peek over the flight first, the flight playing on", () => {
    const stack = createLayerStack({ history: NO_LAYER_HISTORY });
    const flight = playingFlight();
    holdFlight(stack, flight);
    stack.open({ kind: "peek", close: () => {} });
    stack.popped(0);
    expect([flight.reverse.mock.calls.length, stack.kinds()]).toEqual([0, ["flight"]]);
  });

  it("finds nothing to reverse once the flight has landed", () => {
    const stack = createLayerStack({ history: NO_LAYER_HISTORY });
    const flight = playingFlight();
    holdFlight(stack, flight);
    flight.end();
    expect([stack.closeTop(), flight.reverse.mock.calls.length]).toEqual([false, 0]);
  });
});

/** A page firing popstate with an entry's state, as the browser does on Back and Forward. */
function standInPage(state = null) {
  const listeners = [];
  return {
    history: { state },
    addEventListener: (_name, listener) => listeners.push(listener),
    removeEventListener: () => {},
    pop(next) {
      this.history.state = next;
      for (const listener of listeners) listener({ state: next });
    }
  };
}

describe("a layer's entry", () => {
  it("is the router's, another view of the same page marked with its position", async () => {
    const router = standInRouter();
    routerLayerHistory(router, standInPage()).push(1);
    await settle();
    expect(router.calls).toEqual([["push", { path: "/home/acme", query: { chat: "9" }, hash: "", force: true, state: { mbLayer: 1 } }]]);
  });

  it("is written after the one before it, never over it", async () => {
    const router = standInRouter();
    const history = routerLayerHistory(router, standInPage());
    history.push(1);
    history.push(2);
    await settle();
    expect(router.calls.map(([, to]) => to.state.mbLayer)).toEqual([1, 2]);
  });

  it("is never written for a page already left", async () => {
    const router = standInRouter();
    const history = routerLayerHistory(router, standInPage());
    void router.push({ query: { chat: "3" } });
    history.push(1);
    await settle();
    expect(router.calls).toEqual([["push", { query: { chat: "3" } }]]);
  });

  it("tells the position Back arrived at", () => {
    const page = standInPage({ mbLayer: 2 });
    const history = routerLayerHistory(standInRouter(), page);
    const positions = [];
    history.listen((position) => positions.push(position));
    page.pop({ mbLayer: 1 });
    page.pop(null);
    expect([positions, history.at()]).toEqual([[1, 0], 0]);
  });
});

describe("a page opened straight on another chat, with a layer's spare entry over it", () => {
  // A card open as the page opened (a first visit's) and closed by its own button leaves its entry: the page's entry is
  // then that spare one, whose only history behind it is the page itself. Mercbot's chat still goes under: the spare
  // entry is marked with it, and it's no layer's entry any more.
  it("still has Mercbot's chat put under it, as no layer's entry", async () => {
    const router = standInRouter();
    const spare = { ...OPENED, back: OPENED.current, position: 1, replaced: false, mbLayer: 1 };
    const seeded = seedDeepEntry(router, spare, { query: { chat: "3" } });
    await settle();
    expect([seeded, router.calls]).toEqual([true, [
      ["replace", { path: "/home/acme", query: { chat: "9" }, hash: "", force: true, state: { mbSeeded: true, mbOwnBehind: { query: { chat: "3" } }, mbLayer: 0 } }],
      ["push", { path: "/home/acme", query: { chat: "9" }, hash: "", force: true, state: { mbSeeded: true } }]
    ]]);
  });
});
