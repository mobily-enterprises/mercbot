<script setup>
import { serverUrl } from "@jskit-ai/http-web/client";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { saidByServer } from "./accountApi.js";
import { computerApi, computerKey } from "./computerApi.js";
import { attachScreenTouch } from "./screenTouch.js";
import MercbotPill from "./MercbotPill.vue";

// A chat's computer's whole desktop over VNC (D-13, D-197), scaled to fit. View-only unless `control` is on;
// in control, the person's mouse and keys go through it. The server lets a screen drive the computer only for the person
// in control as its ticket was given (D16), so a change of control opens the screen again with a new ticket.
const props = defineProps({
  // The chat whose computer it is.
  chatId: { type: String, required: true },
  awake: { type: Boolean, default: false },
  control: { type: Boolean, default: false },
  // Why the computer didn't start, when its last wake failed: shown with Try again, which asks for another (`retry`).
  problem: { type: String, default: "" }
});
const emit = defineEmits(["connected", "disconnected", "retry", "zoom"]);

const target = ref(null);
const viewport = ref(null);
// The view's zoom (D-201): 1 fits the whole desktop; pinching grows the box noVNC fits it into, which the viewport
// scrolls (screenTouch.js).
const zoom = ref(1);
function show(next, left, top) {
  const box = target.value;
  const frame = viewport.value;
  if (!box || !frame) return;
  zoom.value = Math.min(4, Math.max(1, next));
  box.style.width = `${zoom.value * 100}%`;
  box.style.height = `${zoom.value * 100}%`;
  frame.scrollLeft = Math.max(0, left);
  frame.scrollTop = Math.max(0, top);
  emit("zoom", zoom.value);
}
const fit = () => show(1, 0, 0);
let detachTouch = null;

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
// A connection that doesn't come up is retried a few times, then shown as failed with a Retry.
const TICKET_MS = 8000;
const HANDSHAKE_MS = 15000;
const ATTEMPTS = 3;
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
// Bumped by every disconnect (a change of bot or of awake, or leaving): a connect still waiting for its ticket or for
// noVNC when it changes stops there, and never opens the screen it was started for.
let generation = 0;

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_resolve, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);
}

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
      const canvas = target.value?.querySelector("canvas");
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

function retry() {
  failed.value = false;
  refusal.value = "";
  attempts = 0;
  connect();
}

async function connect() {
  if (rfb || connecting || failed.value || !props.awake || !target.value) return;
  connecting = true;
  const started = generation;
  try {
    // noVNC (about 180 KB) loads with the first screen shown, not with every page of the home.
    const [{ ticket }, { default: RFB }] = await Promise.all([withTimeout(computerApi.ticket(props.chatId), TICKET_MS), import("@novnc/novnc")]);
    if (started !== generation) return;
    rfb = new RFB(target.value, socketChannel(vncAddress(ticket)));
    rfb.scaleViewport = true;
    rfb.resizeSession = false;
    rfb.viewOnly = !props.control;
    rfb.focusOnClick = props.control;
    rfb.background = "transparent";
    const current = rfb;
    handshakeTimer = setTimeout(() => current.disconnect(), HANDSHAKE_MS);
    rfb.addEventListener("connect", async () => {
      clearTimeout(handshakeTimer);
      await firstFrame();
      if (rfb !== current) return;
      attempts = 0;
      connected.value = true;
      if (props.control) current.focus();
      emit("connected");
    });
    rfb.addEventListener("disconnect", () => {
      clearTimeout(handshakeTimer);
      if (rfb !== current) return;
      rfb = null;
      const wasConnected = connected.value;
      connected.value = false;
      emit("disconnected");
      if (wasConnected) retryTimer = setTimeout(connect, 1500);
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
  // The screen that showed is gone (its own disconnect, above, is no longer heard): it says it's connecting or starting
  // again, and the live view no longer offers what needs it, until the next screen's first frame.
  if (connected.value) {
    connected.value = false;
    emit("disconnected");
  }
}

// A change of control, of chat or of awake opens the screen again from the start (connect waits while it's asleep).
function startOver() {
  disconnect();
  retry();
}
watch(() => props.control, startOver);
// Only another chat's computer starts the screen over: doing it needlessly would black it out for a second or two.
watch([() => computerKey(props.chatId), () => props.awake], startOver);

onMounted(() => {
  connect();
  if (viewport.value) {
    detachTouch = attachScreenTouch(viewport.value, {
      canvas: () => target.value?.querySelector("canvas"),
      control: () => props.control,
      view: () => ({ zoom: zoom.value, left: viewport.value.scrollLeft, top: viewport.value.scrollTop }),
      show
    });
  }
});
onBeforeUnmount(() => {
  detachTouch?.();
  disconnect();
});

defineExpose({ focus: () => rfb?.focus(), fit });
</script>

<template>
  <v-theme-provider theme="dark" with-background class="mb-vnc">
    <div ref="viewport" class="mb-vnc__viewport">
      <div ref="target" class="mb-vnc__target" />
    </div>
    <div v-if="failed" class="mb-vnc__waiting mb-vnc__waiting--failed" role="alert">
      <p>{{ refusal || "Couldn't reach the screen." }}</p>
      <MercbotPill tone="dark" @click.stop="retry">Try again</MercbotPill>
    </div>
    <div v-else-if="problem && !awake" class="mb-vnc__waiting mb-vnc__waiting--failed" role="alert">
      <p>The computer didn't start. {{ problem }}</p>
      <MercbotPill tone="dark" @click.stop="emit('retry')">Try again</MercbotPill>
    </div>
    <div v-else-if="!connected" class="mb-vnc__waiting">
      <span class="mb-vnc__dots" aria-hidden="true"><span /><span /><span /></span>
      <p>{{ awake ? "Connecting to the screen…" : "Starting the desktop…" }}</p>
    </div>
  </v-theme-provider>
</template>

<style scoped>
.mb-vnc {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: rgb(var(--v-theme-surface));
}

/* The fingers are the view's (screenTouch.js): the browser neither scrolls nor zooms the page under them. */
.mb-vnc__viewport {
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
}

.mb-vnc__target {
  width: 100%;
  height: 100%;
}

.mb-vnc__waiting {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
  pointer-events: none;
}

.mb-vnc__waiting--failed {
  pointer-events: auto;
}

.mb-vnc__waiting p {
  margin: 0;
}

.mb-vnc__dots {
  display: flex;
  gap: 5px;
}

.mb-vnc__dots span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgb(var(--v-theme-on-surface-variant));
  animation: mb-vnc-dot 1s ease-in-out infinite;
}

.mb-vnc__dots span:nth-child(2) {
  animation-delay: 0.15s;
}

.mb-vnc__dots span:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes mb-vnc-dot {
  0%, 100% { opacity: 0.3; transform: translateY(0); }
  50% { opacity: 1; transform: translateY(-3px); }
}

@media (prefers-reduced-motion: reduce) {
  .mb-vnc__dots span {
    animation: none;
    opacity: 0.7;
  }
}
</style>
