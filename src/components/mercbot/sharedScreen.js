import { serverUrl } from "@jskit-ai/http-web/client";
import { computed, effectScope, onScopeDispose, ref, shallowRef, toValue, watch } from "vue";
import { saidByServer } from "./accountApi.js";
import { computerApi, computerKey, useComputerStream } from "./computerApi.js";
import { typeOn } from "./computerPaste.js";
import { screenQuality } from "./livePeek.js";

// One live picture per chat's computer (D-13, D-185, D-197): every view of it (the small screen in a room or beside
// Mercbot, the big view on the stage or over the chat, the working screen and the Your turn card) shows the same
// connection, so growing and shrinking never reconnects or goes black. Each computer shown has one state stream
// (useComputerStream) and one noVNC screen drawing into its own element; the views using it are counted, and the last
// one gone closes both, a moment later (LINGER_MS), so a view drawn again in its place keeps them. The views that show
// the picture (MercbotVncScreen.vue) hold it: the element sits in the frame of the one that holds it, a full view before
// a small one (where the person looks: a room's slot, or Watch small) before one in a chat's line (`inline`: the working
// screen and the Your turn card, drawn by themselves as a bot works), the latest of each first. Its quality follows that view's size
// (livePeek.js screenQuality); a small one with the tab hidden asks for no picture at all. Taking over is the one
// deliberate reconnect: the server lets a screen drive the computer only for the person in control as its ticket was
// given (D16), so a view that drives a screen whose ticket didn't opens it again with a new ticket; a driver's screen
// the server ended as control passed opens again at once.

/** How long a computer nobody shows keeps its screen, for a view drawn again in its place. */
export const LINGER_MS = 1000;
// A connection that doesn't come up is retried a few times, then shown as failed with a Retry.
const TICKET_MS = 8000;
const HANDSHAKE_MS = 15000;
const ATTEMPTS = 3;

// readable-check: allow module-state - shared resource: one live screen per chat's computer, whichever views show it
const screens = new Map();

/** The page's document, or null outside a browser (as a server renders a view). */
// readable-check: allow method-probe - platform object: there is no page outside a browser
export const pageDocument = () => (typeof document === "undefined" ? null : document);

// noVNC checks a channel's properties on its own prototype only; some browsers (like the
// preview's) subclass WebSocket, so hand it a plain object that forwards to the real socket.
function socketChannel(url) {
  // readable-check: allow no-raw-network - platform object: noVNC drives the socket itself from its first moment (its own handshake, the computer's one-use ticket, the "binary" subprotocol), at the server address serverUrl() gives
  const socket = new WebSocket(url, ["binary"]);
  const channel = {
    send: (data) => socket.send(data),
    close: (...args) => socket.close(...args)
  };
  for (const prop of ["binaryType", "onerror", "onmessage", "onopen", "onclose"]) {
    Object.defineProperty(channel, prop, { enumerable: true, get: () => socket[prop], set: (value) => { socket[prop] = value; } });
  }
  for (const prop of ["protocol", "readyState", "url", "bufferedAmount"]) {
    Object.defineProperty(channel, prop, { enumerable: true, get: () => socket[prop] });
  }
  return channel;
}
/** The computer's screen socket on the server (inside an app too), its ws: or wss: address, with its one-use ticket. */
function vncAddress(ticket) {
  const address = new URL(serverUrl(`/api/computer-vnc?ticket=${encodeURIComponent(ticket)}`), window.location.href);
  address.protocol = address.protocol === "https:" ? "wss:" : "ws:";
  return address.toString();
}

// The wait ends with the answer: no timer outlives a ticket that came.
function withTimeout(promise, ms) {
  let timer = null;
  const late = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error("timed out")), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** A view's place in the order of who holds the picture: full, then small, then in a chat's line. */
const rankOf = (view) => (toValue(view.inline) ? 0 : toValue(view.small) ? 1 : 2);
const RANK_NAMES = Object.freeze(["inline", "small", "full"]);

/**
 * The live screen of computer `key`: its stream, its one noVNC screen and the views holding it.
 * @param {string} key
 */
function openScreen(key) {
  const scope = effectScope(true);
  return scope.run(() => {
    const stream = useComputerStream(ref(key), ref(true));
    // The element noVNC draws in, moved into the frame of the view holding it; none outside a browser.
    const element = pageDocument()?.createElement("div") ?? null;
    if (element) element.className = "mb-shared-screen";
    const views = shallowRef([]);
    const holder = computed(() => views.value.reduce((best, view) => (!best || rankOf(view) >= rankOf(best) ? view : best), null));
    const hidden = ref(Boolean(pageDocument()?.hidden));
    const seen = () => { hidden.value = Boolean(pageDocument()?.hidden); };
    pageDocument()?.addEventListener("visibilitychange", seen);

    const connected = ref(false);
    const failed = ref(false);
    // Why the server refused the screen (its ticket refused: a 4xx with its words), said at once with Try again; trying
    // again by itself can't help. "" while nothing refused it.
    const refusal = ref("");
    let rfb = null;
    let connecting = false;
    let retryTimer = null;
    let handshakeTimer = null;
    let attempts = 0;
    // Whether the screen open now, or the one whose ticket is on its way, was asked for to drive the computer.
    let driving = false;
    // Bumped by every disconnect: a connect still waiting for its ticket or for noVNC stops there, and never opens the
    // screen it was started for.
    let generation = 0;

    const drives = () => Boolean(holder.value && toValue(holder.value.control) && !toValue(holder.value.small));
    const away = computed(() => Boolean(holder.value && toValue(holder.value.small) && hidden.value));
    // Shown: the computer awake, a view holding it, and not only small on a hidden tab.
    const wanted = computed(() => stream.state.value === "awake" && Boolean(holder.value) && !away.value);

    function tryAgainLater(delay) {
      attempts += 1;
      if (attempts >= ATTEMPTS) failed.value = true;
      else retryTimer = setTimeout(connect, delay);
    }

    // "Connected" means the desktop is actually showing: wait for a first non-blank frame.
    function firstFrame() {
      return new Promise((resolve) => {
        const started = Date.now();
        const check = () => {
          const canvas = element?.querySelector("canvas");
          let drawn = false;
          try {
            const context = canvas?.getContext("2d");
            for (const [x, y] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.75], [0.5, 0.1]]) {
              const [r, g, b] = context.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data;
              if (r + g + b > 60) drawn = true;
            }
          } catch {
            drawn = false;
          }
          if (drawn || Date.now() - started > 5000 || !rfb) resolve();
          else setTimeout(check, 150);
        };
        check();
      });
    }

    async function connect() {
      if (rfb || connecting || failed.value || !wanted.value || !element) return;
      connecting = true;
      const started = generation;
      driving = drives();
      try {
        // noVNC (about 180 KB) loads with the first screen shown, not with every page of the home.
        const [{ ticket }, { default: RFB }] = await Promise.all([withTimeout(computerApi.ticket(key), TICKET_MS), import("@novnc/novnc")]);
        if (started !== generation) return;
        rfb = new RFB(element, socketChannel(vncAddress(ticket)));
        rfb.scaleViewport = true;
        rfb.resizeSession = false;
        rfb.background = "transparent";
        fit(rfb);
        const current = rfb;
        handshakeTimer = setTimeout(() => current.disconnect(), HANDSHAKE_MS);
        rfb.addEventListener("connect", async () => {
          clearTimeout(handshakeTimer);
          await firstFrame();
          if (rfb !== current) return;
          attempts = 0;
          connected.value = true;
          if (drives()) current.focus();
        });
        rfb.addEventListener("disconnect", () => {
          clearTimeout(handshakeTimer);
          if (rfb !== current) return;
          rfb = null;
          const wasConnected = connected.value;
          connected.value = false;
          // A driver's screen ended as control passed (D16) opens again at once, as the screen it now may be.
          if (wasConnected) retryTimer = setTimeout(connect, driving && !drives() ? 0 : 1500);
          else tryAgainLater(1500);
        });
      } catch (error) {
        if (started !== generation) return;
        if (error?.status >= 400 && error?.status < 500) {
          refusal.value = saidByServer(error, "This screen can't be shown.");
          failed.value = true;
        } else {
          tryAgainLater(2000);
        }
      } finally {
        if (started === generation) connecting = false;
      }
    }

    function disconnect() {
      generation += 1;
      connecting = false;
      clearTimeout(retryTimer);
      clearTimeout(handshakeTimer);
      const current = rfb;
      rfb = null;
      current?.disconnect();
      connected.value = false;
    }

    function retry() {
      failed.value = false;
      refusal.value = "";
      attempts = 0;
      connect();
    }

    /** The screen as the view holding it wants it: its quality, and its mouse and keys only for a driver's. */
    function fit(screen) {
      const view = holder.value;
      screenQuality(screen, Boolean(view && toValue(view.small)));
      screen.viewOnly = !drives();
      screen.focusOnClick = drives();
    }

    // Shown, it connects; asleep, held by nobody or only small on a hidden tab, it closes, and opens afresh when shown.
    watch(wanted, (shown) => (shown ? retry() : disconnect()));
    // The element goes into the holder's frame, and the screen takes on its size and control; taking over opens it again,
    // or asks again for a screen whose watcher's ticket is still on its way.
    watch(() => {
      const view = holder.value;
      return [view, view && toValue(view.frame), view && toValue(view.small), view && toValue(view.control)];
    }, ([, frame]) => {
      if (frame && element && element.parentNode !== frame) frame.appendChild(element);
      if (rfb) fit(rfb);
      if ((rfb || connecting) && drives() && !driving) {
        disconnect();
        retry();
      }
    }, { immediate: true });

    onScopeDispose(() => {
      disconnect();
      pageDocument()?.removeEventListener("visibilitychange", seen);
      element?.remove();
    });

    return {
      key,
      users: 0,
      linger: null,
      stream,
      connected,
      failed,
      refusal,
      holder,
      close: () => scope.stop(),
      /** Adds a view holding the picture; answers how to take it away. */
      hold(view) {
        views.value = [...views.value, view];
        return () => { views.value = views.value.filter((each) => each !== view); };
      },
      retry,
      /** Types a paste on the computer (D-282), while the screen shows: answers whether it did. */
      type(text) {
        if (!rfb || !connected.value) return false;
        typeOn(rfb, text);
        if (drives()) rfb.focus();
        return true;
      },
      focus: () => rfb?.focus()
    };
  });
}

function acquire(key) {
  // Outside a browser (a view rendered on a server) there's no picture to share: each view has its own state.
  if (!pageDocument()) return Object.assign(openScreen(key), { users: 1 });
  let screen = screens.get(key);
  if (!screen) {
    screen = openScreen(key);
    screens.set(key, screen);
  }
  clearTimeout(screen.linger);
  screen.users += 1;
  return screen;
}

function release(screen) {
  screen.users -= 1;
  if (screen.users > 0) return;
  if (screens.get(screen.key) !== screen) {
    screen.close();
    return;
  }
  screen.linger = setTimeout(() => {
    if (screen.users > 0 || screens.get(screen.key) !== screen) return;
    screens.delete(screen.key);
    screen.close();
  }, LINGER_MS);
}

/**
 * Chat `chatId`'s computer's one live screen, while `active`: its state stream's parts (useComputerStream: state, url,
 * error, start, heard, link, learned, reconnect), whether its picture shows (`connected`), its failure (`failed`, the
 * server's `refusal`) and Try again (`retry`), a paste typed on it (`type`) and its focus. A view that shows the picture
 * gives its `frame` (the element it goes in), whether it's `small` or `inline` and whether it drives the computer
 * (`control`); `here` says whether the picture is in its frame now, and `shownIn` the kind of view holding it ("small",
 * "inline" or "full"; "" while none does).
 * @param {import("vue").MaybeRefOrGetter<string | number>} chatId
 * @param {{ active?: import("vue").MaybeRefOrGetter<boolean>, frame?: import("vue").Ref<Element | null> | null,
 *   small?: import("vue").MaybeRefOrGetter<boolean>, inline?: import("vue").MaybeRefOrGetter<boolean>,
 *   control?: import("vue").MaybeRefOrGetter<boolean> }} [view]
 */
export function useSharedScreen(chatId, { active = true, frame = null, small = false, inline = false, control = false } = {}) {
  const current = shallowRef(null);
  const view = { frame, small, inline, control };
  let letGo = () => {};
  watch(() => [computerKey(toValue(chatId)), Boolean(toValue(active))], ([key, on]) => {
    // The next one is taken before the last is let go, so neither closes between them.
    const next = key && on ? acquire(key) : null;
    letGo();
    letGo = () => {};
    if (next) {
      const unhold = frame ? next.hold(view) : () => {};
      letGo = () => {
        unhold();
        release(next);
      };
    }
    current.value = next;
  }, { immediate: true });
  onScopeDispose(() => {
    letGo();
    letGo = () => {};
  });

  const streamed = (name, fallback) => computed(() => (current.value ? current.value.stream[name].value : fallback));
  const own = (name, fallback) => computed(() => (current.value ? current.value[name].value : fallback));
  return {
    state: streamed("state", "asleep"),
    url: streamed("url", ""),
    error: streamed("error", ""),
    start: streamed("start", null),
    // Who turned the computer off from the app ({ userId, at }), or null: nothing wakes it by itself then.
    off: streamed("off", null),
    heard: streamed("heard", false),
    link: streamed("link", { status: "connecting", attempt: 1 }),
    connected: own("connected", false),
    failed: own("failed", false),
    refusal: own("refusal", ""),
    here: computed(() => Boolean(current.value && current.value.holder.value === view)),
    shownIn: computed(() => {
      const holder = current.value?.holder.value;
      return holder ? RANK_NAMES[rankOf(holder)] : "";
    }),
    /** The computer's status as an answer gave it (a wake's, a Retry's): taken only while the stream hasn't spoken. */
    learned: (status) => current.value?.stream.learned(status),
    /** Opens a refused stream again, its tries counted afresh. */
    reconnect: () => current.value?.stream.reconnect(),
    retry: () => current.value?.retry(),
    type: (text) => Boolean(current.value?.type(text)),
    focus: () => current.value?.focus()
  };
}
