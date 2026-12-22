import { inject, onBeforeUnmount, onMounted, provide, watch } from "vue";
import { useRouter } from "vue-router";

// One way out of everything (amazing mode; the owner: "it must ALWAYS be able to cancel"). Whatever opens over the chat
// is a layer: a peek, the Pocket or the Find card, a card (one stacked on another too), a card tray, the stage or the
// full live view, a flight still playing. Back, Escape, a swipe down and a tap outside close the topmost one, always in
// this order, the most recently opened first among layers of a kind. A layer that opens adds an entry to the tab's
// history (the router's: another view of the same page), so the platform's Back closes it. An app never steps back
// through history itself (JSKIT's Material 3 rules), so a layer closed on the page (its close, its own button, Escape)
// leaves its entry; the entries the open layers hold are always the topmost, so Back closes a layer for as long as one
// is open, and the next layer to open takes a spare entry over rather than adding one. A flight adds none: it's over
// in half a second, and Back during it reverses it from where it is.

/** The order layers close in, the first closing first: peek, Pocket/Find, card, card tray, stage/live view, flight. */
export const LAYER_ORDER = Object.freeze(["peek", "pocket", "find", "card", "tray", "stage", "live", "flight"]);
const RANK = Object.freeze({ peek: 0, pocket: 1, find: 1, card: 2, tray: 3, stage: 4, live: 4, flight: 5 });

/** How long a move Mercbot starts himself is announced before it plays, in ms, with "Stay here" to refuse it. */
export const STAY_HERE_MS = 1500;

/**
 * Where layers' entries go: `push(at)` adds an entry over the one the page is on, the `at`th of the layers'.
 * @typedef {{ push: (at: number) => void }} LayerHistory
 */

/** No history to keep entries in (off a page): layers add none. @type {LayerHistory} */
export const NO_LAYER_HISTORY = Object.freeze({ push: () => {} });

/**
 * @typedef {{ kind: string, close: () => void, entry?: boolean }} LayerSpec
 * `kind` is one of LAYER_ORDER, `close` closes it (the view's own close: it then lets the layer go), `entry` false for a
 * layer that adds no history entry (a flight always adds none).
 */

/**
 * The open layers, in the order they close. The page is on the `at`th of the layers' history entries (0: the page's
 * own); the layers holding one hold the topmost, the rest are spare, left by layers closed on the page. A layer opening
 * takes a spare one over, and `history` (LayerHistory) gets a new one only where there is none.
 * @param {{ history: LayerHistory, on?: () => boolean }} options `on` says whether layers open at all
 */
export function createLayerStack({ history, on = () => true }) {
  let layers = [];
  let opened = 0;
  let at = 0;

  const entries = () => layers.filter((layer) => layer.held);
  const topOf = (list) => list.reduce((top, layer) => (!top || RANK[layer.kind] < RANK[top.kind]
    || (RANK[layer.kind] === RANK[top.kind] && layer.seq > top.seq) ? layer : top), null);

  // What waits for every layer to close (whenEmpty), run as the last one does.
  let waiting = [];
  function remove(layer) {
    if (!layers.includes(layer)) return false;
    layers = layers.filter((other) => other !== layer);
    if (!layers.length && waiting.length) {
      const due = waiting;
      waiting = [];
      for (const run of due) run();
    }
    return true;
  }

  /**
   * Opens a layer; answers what lets it go again, called as it closes (however it closes; a second call does nothing).
   * @param {LayerSpec} spec
   * @returns {() => void}
   */
  function open({ kind, close, entry = true }) {
    if (!(kind in RANK)) throw new Error(`No such layer: ${kind}`);
    if (!on()) return () => {};
    const held = entry && kind !== "flight";
    if (held && entries().length + 1 > at) {
      at += 1;
      history.push(at);
    }
    const layer = { kind, close, seq: (opened += 1), held };
    layers = [...layers, layer];
    return () => remove(layer);
  }

  /** Closes the topmost layer (Escape, a swipe down, a tap outside), answering whether there was one. */
  function closeTop() {
    const top = topOf(layers);
    if (!top) return false;
    remove(top);
    top.close();
    return true;
  }

  /**
   * The person went back (or forward) to the layers' `position`th entry (0: the page's own): a layer closes for each
   * entry left, topmost first. Back during a flight, with no layer to close, reverses the flight. Answers whether any
   * closed.
   * @param {number} position
   */
  function popped(position) {
    let steps = at - position;
    at = position;
    let closed = false;
    for (; steps > 0 && entries().length; steps -= 1) {
      const top = topOf(entries());
      remove(top);
      top.close();
      closed = true;
    }
    if (closed) return true;
    for (const flight of layers.filter((layer) => layer.kind === "flight")) {
      remove(flight);
      flight.close();
      closed = true;
    }
    return closed;
  }

  /**
   * A navigation took the history over (another chat, a page), arriving on the layers' `position`th entry (a spare one
   * left there before; 0: none): the layers still open hold no entries.
   * @param {number} [position]
   */
  function forgetEntries(position = 0) {
    for (const layer of layers) layer.held = false;
    at = position;
  }

  /** The open layers' kinds, topmost first. */
  function kinds() {
    return [...layers].sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.seq - a.seq).map((layer) => layer.kind);
  }

  /** How many layers are open. */
  function count() {
    return layers.length;
  }

  /**
   * Runs `run` once no layer is open: at once, or as the last one closes. What changes the history under the person
   * (Mercbot's chat put behind a page opened on another, seedDeepEntry) waits for it, so it never moves or closes what
   * they just opened.
   * @param {() => void} run
   */
  function whenEmpty(run) {
    if (!layers.length) run();
    else waiting = [...waiting, run];
  }

  return Object.freeze({
    open,
    closeTop,
    popped,
    forgetEntries,
    kinds,
    count,
    whenEmpty
  });
}

/** The layers where the shell provides none (Classic, a page outside the shell): nothing opens. */
export const NO_LAYERS = createLayerStack({ history: NO_LAYER_HISTORY, on: () => false });

/**
 * A playing flight (a Web Animation) as a layer: Escape or Back while it plays reverses it from where it is, and it lets
 * go as it ends. Answers what lets it go at once.
 * @param {ReturnType<typeof createLayerStack>} stack
 * @param {{ reverse: () => void, addEventListener: (name: string, listener: () => void, options?: object) => void } | null} animation
 */
export function holdFlight(stack, animation) {
  if (!animation) return () => {};
  const release = stack.open({ kind: "flight", close: () => animation.reverse() });
  animation.addEventListener("finish", release, { once: true });
  animation.addEventListener("cancel", release, { once: true });
  return release;
}

/** Which of the layers' entries a history state is (0: the page's own). @param {unknown} state */
const layerPosition = (state) => Number(state?.mbLayer) || 0;

/**
 * The router as layers use it: each entry another view of the same page, with the same address, marked in its state
 * with its position. The router writes one at a time, each once the navigation before it is over, so none cancels
 * another, and none is written for a page already left. `listen(popped)` hears Back and Forward, telling the position
 * arrived at and the entry's state; the router hears them too, and stays where it is.
 * @param {import("vue-router").Router} router
 * @param {Window} page
 */
export function routerLayerHistory(router, page) {
  // Our entries, one after another; and the router's navigation under way (anyone's), which each waits for.
  let queue = Promise.resolve();
  let idle = Promise.resolve();
  let release = null;
  const stopBefore = router.beforeEach(() => {
    if (!release) idle = new Promise((resolve) => { release = resolve; });
  });
  const stopAfter = router.afterEach(() => {
    release?.();
    release = null;
  });
  return {
    push(at) {
      const from = router.currentRoute.value.fullPath;
      queue = queue.then(() => idle).then(() => {
        const { path, query, hash, fullPath } = router.currentRoute.value;
        if (fullPath !== from) return null;
        return router.push({ path, query, hash, force: true, state: { mbLayer: at } });
      }).catch(() => null);
    },
    /**
     * Runs `run` once the entries asked for before it are written and the router's navigation is over, one started by
     * the event under way among them (Back, whose popstate the router hears after the layers do): a navigation `run`
     * starts would be cancelled by it.
     * @param {() => unknown} run
     */
    after(run) {
      queue = queue.then(() => new Promise((resolve) => setTimeout(resolve))).then(() => idle).then(run).catch(() => null);
    },
    /** The position the page is on now. */
    at: () => layerPosition(page.history.state),
    listen(popped) {
      const onPop = (event) => popped(layerPosition(event.state), event.state);
      page.addEventListener("popstate", onPop, true);
      return () => page.removeEventListener("popstate", onPop, true);
    },
    /** Stops following the router. */
    stop() {
      stopBefore();
      stopAfter();
    }
  };
}

/**
 * A page opened straight on another chat (a notification, a shared link, a routine's chat), with nothing behind it in
 * this tab: Mercbot's chat goes under it, so Back lands there rather than leaving. His chat is never shown to put it
 * there (a switch, even for a moment, loses what the person types or touches): the entry the page is on becomes the
 * chat shown again, marked with his chat (`mbOwnBehind`, `own`: a location on this page), and the chat shown is opened
 * again over it; Back onto the marked entry shows his chat then (provideLayerStack). Answers whether it did: never twice,
 * never where there is history behind the page (`state`, the entry's). An entry a layer left spare (`mbLayer`) has only
 * the page itself behind it: it's marked in the same way, as no layer's entry.
 * @param {Pick<import("vue-router").Router, "currentRoute" | "replace" | "push">} router
 * @param {{ back?: unknown, current?: unknown, mbSeeded?: boolean, mbLayer?: number } | null} state
 * @param {import("vue-router").RouteLocationRaw & object} own
 */
export function seedDeepEntry(router, state, own) {
  const spare = layerPosition(state) > 0 && state.back === state.current;
  if (!state?.current || (state.back && !spare) || state.mbSeeded) return false;
  const { path, query, hash } = router.currentRoute.value;
  // The same chat, written again (`force`): the router shows nothing new.
  const here = { path, query, hash, force: true };
  void router.replace({ ...here, state: { mbSeeded: true, mbOwnBehind: own, mbLayer: 0 } })
    .then(() => router.push({ ...here, state: { mbSeeded: true } }))
    .catch(() => null);
  return true;
}

/** Mercbot's chat an entry marks as behind the chat it shows (seedDeepEntry), or null. @param {unknown} state */
export const ownBehind = (state) => state?.mbOwnBehind || null;

/**
 * A move Mercbot starts himself (going to a place for the person): announced first, "Going to <place>… Stay here", and
 * played `wait` ms later unless refused (`cancel`, answering whether it was still waiting).
 * @param {string} place
 * @param {() => void} go
 * @param {{ wait?: number, timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout } }} [options]
 */
export function announcedMove(place, go, { wait = STAY_HERE_MS, timers = globalThis } = {}) {
  let timer = timers.setTimeout(() => {
    timer = null;
    go();
  }, wait);
  return {
    place,
    line: `Going to ${place}…`,
    get waiting() {
      return timer !== null;
    },
    cancel() {
      if (timer === null) return false;
      timers.clearTimeout(timer);
      timer = null;
      return true;
    }
  };
}

/** How far down a finger moves, in px, for a swipe down. */
export const SWIPE_DOWN_PX = 64;
/** How near a surface's top a swipe down starts, in px, to close it: the rest of it scrolls. */
export const SWIPE_EDGE_PX = 24;

/**
 * Whether a finger going from `start` to `end` swiped down: far enough, and more down than sideways.
 * @param {{ x: number, y: number }} start
 * @param {{ x: number, y: number }} end
 */
export function swipedDown(start, end) {
  const down = end.y - start.y;
  return down >= SWIPE_DOWN_PX && Math.abs(end.x - start.x) < down;
}

/**
 * A swipe down closing the topmost layer (amazing mode), as Back and Escape do: on a card's head anywhere, on a surface
 * (an open page, the live view) only from its top edge (`edge`), so its own content still scrolls. `start` takes the
 * touch and, with `edge`, the surface's box; `end` closes the top layer when it was a swipe down.
 * @param {ReturnType<typeof createLayerStack>} stack
 * @param {{ edge?: boolean }} [options]
 */
export function swipeCloser(stack, { edge = false } = {}) {
  let from = null;
  const point = (event) => ({ x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY });
  function start(event, box = { top: 0 }) {
    from = point(event);
    if (edge && from.y - box.top > SWIPE_EDGE_PX) from = null;
  }
  function end(event) {
    const began = from;
    from = null;
    if (began && swipedDown(began, point(event))) stack.closeTop();
  }
  return Object.freeze({
    start,
    end
  });
}

/**
 * Whether a tap outside closes a layer of `kind`: a peek and the Pocket, which are glanced at, yes; a card, which may be
 * half filled, a tray, the stage or the live view, never (their close, Back, Escape or a swipe down do).
 * @param {string} kind
 */
export function closesOnTapOutside(kind) {
  return kind === "peek" || kind === "pocket";
}

/** The key the shell provides its layers under. */
export const LAYER_STACK_KEY = Symbol("mercbot.layer-stack");

/**
 * The shell's layers (amazing mode, while `on()`): provided to everything in it, with the browser's Back and Escape
 * closing the topmost. Escape is left to a Vuetify dialog open over the page, and to whatever handled it already.
 * @param {{ on: () => boolean }} options
 */
export function provideLayerStack({ on }) {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  const page = typeof window === "undefined" || !window.history ? null : window;
  const router = page ? useRouter() : null;
  const history = router ? routerLayerHistory(router, page) : null;
  const stack = createLayerStack({ history: history || NO_LAYER_HISTORY, on });
  provide(LAYER_STACK_KEY, stack);
  let stopListening = null;
  const onKey = (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !on() || !stack.count()) return;
    if (document.querySelector(".v-overlay--active")) return;
    if (stack.closeTop()) event.preventDefault();
  };
  onMounted(() => {
    if (!history) return;
    stopListening = history.listen((position, state) => {
      stack.popped(position);
      // Back onto the entry marked with Mercbot's chat behind the chat a link opened (seedDeepEntry): his chat, in its
      // place, once the router is done going back, and only while the page is still there.
      if (ownBehind(state)) {
        history.after(() => ownBehind(page.history.state) && router.replace({ ...ownBehind(page.history.state), state: { mbOwnBehind: null } }));
      }
    });
    page.addEventListener("keydown", onKey);
  });
  onBeforeUnmount(() => {
    stopListening?.();
    history?.stop();
    page?.removeEventListener("keydown", onKey);
  });
  return {
    stack,
    /** The router moved on its own (another chat, a page): the layers still open hold no entries. */
    navigated() {
      stack.forgetEntries(history?.at() || 0);
    },
    /**
     * Mercbot's chat (`own`, a location on this page) under a page opened straight on another chat (seedDeepEntry),
     * once no layer is open: a peek or a card the person opened meanwhile stays, and the page stays where it is.
     * @param {import("vue-router").RouteLocationRaw & object} own
     */
    seedBehind(own) {
      // Read as it runs, once the router is done with what closed the last layer (Back): once the person has moved on
      // (an entry behind theirs), nothing is put behind it.
      // The page is then on an entry of its own, no layer's: one a closed layer left spare is marked, not spare any more.
      // A layer opened while it waited for the router (a peek tapped as the page settles) is waited for in turn.
      if (!history) return false;
      const seed = () => history.after(() => {
        if (stack.count()) stack.whenEmpty(seed);
        else if (seedDeepEntry(router, page.history.state, own)) stack.forgetEntries(0);
      });
      stack.whenEmpty(seed);
      return true;
    }
  };
}

/** The shell's layers, or none outside it. @returns {ReturnType<typeof createLayerStack>} */
function injectedLayers() {
  return inject(LAYER_STACK_KEY, NO_LAYERS);
}

/**
 * A layer of `kind` while `shown()` is true, closed by `close`; for a part of the shell (a peek, a view over the chat).
 * @param {string} kind
 * @param {() => boolean} shown
 * @param {() => void} close
 * @param {{ entry?: boolean, stack?: ReturnType<typeof createLayerStack> }} [options] `stack` the shell's, when it has
 *   it at hand
 */
export function useLayer(kind, shown, close, { entry = true, stack = injectedLayers() } = {}) {
  let release = null;
  watch(() => Boolean(shown()), (open) => {
    release?.();
    release = open ? stack.open({ kind, close, entry }) : null;
  }, { immediate: true });
  onBeforeUnmount(() => release?.());
}
