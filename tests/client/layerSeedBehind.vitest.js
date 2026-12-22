import { h } from "vue";
import { routerKey } from "vue-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { provideLayerStack } from "../../src/components/mercbot/layerStack.js";

// Mercbot's chat put under a page opened straight on another chat, once no layer is open (amazing mode, plan item 9):
// where Back closes the last layer, the router is itself going back as that happens, so Mercbot's chat goes under once
// that's over, never inside it, where the router's own navigation would cancel it; it goes under as the chat shown,
// marked, never by showing his chat; and Back onto it shows his chat, once the router is done going back. The router
// and the page are stand-ins: the router notes what it's asked, and goes back as the page's Back asks.

afterEach(() => vi.unstubAllGlobals());

const OPENED = { back: null, current: "/home/acme?chat=9", forward: null, position: 0, replaced: true, scroll: null };

/** The layers provided on stand-ins, as the shell provides them. */
function provided() {
  const standing = standIns();
  vi.stubGlobal("window", standing.page);
  let layers = null;
  bareMount({
    setup() {
      layers = provideLayerStack({ on: () => true });
      return () => h("div");
    }
  }, {}, [{ install: (app) => app.provide(routerKey, standing.router) }]);
  return { ...standing, layers };
}

function standIns() {
  const calls = [];
  const before = [];
  const after = [];
  let pending = null;
  const router = {
    currentRoute: { value: { path: "/home/acme", query: { chat: "9" }, hash: "", fullPath: "/home/acme?chat=9" } },
    beforeEach: (hook) => before.push(hook) && (() => {}),
    afterEach: (hook) => after.push(hook) && (() => {}),
    // A navigation started while another is under way cancels that one, as the router does.
    async navigate(kind, to) {
      const mine = {};
      pending = mine;
      before.forEach((hook) => hook());
      await Promise.resolve();
      if (pending === mine) calls.push([kind, to.query?.chat ?? "", to.state || {}]);
      after.forEach((hook) => hook());
    },
    push: (to) => router.navigate("push", to),
    replace: (to) => router.navigate("replace", to)
  };
  const listeners = [];
  const page = {
    history: { state: { ...OPENED } },
    addEventListener: (name, listener) => name === "popstate" && listeners.push(listener),
    removeEventListener: () => {},
    // Back: the page's own popstate listeners, then the router's going back, as the browser runs them.
    back(state) {
      page.history.state = state;
      listeners.forEach((listener) => listener({ state }));
      void router.navigate("pop", { query: { chat: "9" } });
    }
  };
  return { router, page, calls };
}

describe("Mercbot's chat put under a page opened on another chat", () => {
  it("goes under once Back closing the last layer is over, not inside it", async () => {
    const { router, page, calls } = standIns();
    vi.stubGlobal("window", page);
    let layers = null;
    let stack = null;
    bareMount({
      setup() {
        layers = provideLayerStack({ on: () => true });
        stack = layers.stack;
        return () => h("div");
      }
    }, {}, [{ install: (app) => app.provide(routerKey, router) }]);
    stack.open({ kind: "card", close: () => {} });
    await nextTurn();
    page.history.state = { ...OPENED, back: OPENED.current, position: 1, replaced: false, mbLayer: 1 };
    layers.seedBehind({ query: { chat: "3" } });
    page.back({ ...OPENED });
    await nextTurn();
    await nextTurn();
    expect(calls.map(([kind, chat, state]) => `${kind} ${chat} ${state.mbOwnBehind?.query.chat ?? ""}`.trim()))
      .toEqual(["push 9", "pop 9", "replace 9 3", "push 9"]);
  });

  // The card that left its entry spare was closed on the page; marking that entry leaves no spare one, so the next layer
  // adds its own entry again, and Back closes it.
  it("gives the next layer an entry of its own after marking an entry a closed card left", async () => {
    const { page, calls, layers } = provided();
    page.history.state = { ...OPENED, back: OPENED.current, position: 1, replaced: false, mbLayer: 1 };
    layers.stack.open({ kind: "card", close: () => {} })();
    layers.seedBehind({ query: { chat: "3" } });
    await nextTurn();
    await nextTurn();
    layers.stack.open({ kind: "peek", close: () => {} });
    await nextTurn();
    expect(calls.map(([kind, chat, state]) => `${kind} ${chat} ${state.mbLayer ?? ""}`.trim())).toEqual(["push 9 1", "replace 9 0", "push 9", "push 9 1"]);
  });

  // Due once nothing was open, it waits for the router's turn; a peek the person opens meanwhile (the room's "+" tapped
  // as the page settles) is left alone, its entry its own, and Mercbot's chat goes under once it closes.
  it("waits for a layer opened while it was due, and goes under once that closes", async () => {
    const { calls, layers } = provided();
    layers.seedBehind({ query: { chat: "3" } });
    const closed = [];
    const letGo = layers.stack.open({ kind: "peek", close: () => closed.push("peek") });
    await nextTurn();
    await nextTurn();
    const whileOpen = calls.map(([kind, chat, state]) => `${kind} ${chat} ${state.mbLayer ?? ""}`.trim());
    // Back still closes the peek: its entry wasn't taken from it.
    layers.stack.popped(0);
    letGo();
    await nextTurn();
    await nextTurn();
    expect([whileOpen, closed, calls.map(([kind, chat, state]) => `${kind} ${chat} ${state.mbLayer ?? ""}`.trim())])
      .toEqual([["push 9 1"], ["peek"], ["push 9 1", "replace 9 0", "push 9"]]);
  });

  it("shows Mercbot's chat on Back onto the entry marked with it, once the router is done going back", async () => {
    const { page, calls } = provided();
    const marked = { ...OPENED, mbSeeded: true, mbOwnBehind: { query: { chat: "3" } }, mbLayer: 0 };
    page.back(marked);
    await nextTurn();
    await nextTurn();
    expect(calls.map(([kind, chat]) => `${kind} ${chat}`)).toEqual(["pop 9", "replace 3"]);
  });
});
