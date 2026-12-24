<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { watchElementVisible } from "@/browser.js";
import { serverUrl } from "@/components/mercbot/serverUrl.js";
import { saidByServer } from "./accountApi.js";
import { pagesApi } from "./filesApi.js";
import { readPageMessage } from "./pageMessages.js";

// A bot's HTML page, sealed (D-40, D-74): framed from its page-only address in a sandbox without
// allow-same-origin, so it has no origin of its own, and credentialless, so nothing it loads carries
// the person's cookies. It talks to Mercbot only through its helper's messages, each checked here:
// sent by this frame, from no origin ("null"), and of exactly one known shape. A link it asks for opens
// in a new tab, and an app (the doorway) is handed to the viewer, only over its helper's line and right after the
// helper said the person pressed in the page.
// `preview` is a card's look at its top: loaded once in sight, never answered. A page in a chat's folder is reached
// through that chat (`chatId`); null for one in the bot's or the home's folder seen outside a chat.
const props = defineProps({
  botId: { type: String, required: true },
  chatId: { type: String, default: null },
  path: { type: String, required: true },
  preview: { type: Boolean, default: false }
});
const emit = defineEmits(["open-app", "failure", "loaded"]);

const holder = ref(null);
const frame = ref(null);
const src = ref("");
const height = ref(0);
const problem = ref("");

// The page's address; only the latest read's answer shows, so a page given meanwhile, or a reload, never shows the
// read before it.
let reading = 0;
async function load() {
  const read = ++reading;
  problem.value = "";
  src.value = "";
  try {
    const { src: address } = await pagesApi.frame(props.botId, props.path, props.chatId);
    // A page's own keyed address: a server path goes to the app's server (serverUrl), which inside a phone app is not the page's.
    if (read === reading) src.value = String(address).startsWith("/") ? serverUrl(address) : address;
  } catch (error) {
    // Gone, said so; refused, the server's own words; any other failure in plain ones, never the server's hidden one.
    if (read === reading) problem.value = error?.status === 404 ? "This page isn't here any more." : saidByServer(error, "This page can't be shown right now.");
  }
}

// The helper's own line (a MessagePort): handed over in the page's first message, before the page's own scripts run, so
// only the helper holds its other end. It is taken once for each frame: a document the page then loads in its frame
// gets none. Over it the helper says each click or key the person really pressed in the page (`pressed`), which no
// script can make, and asks for links and apps.
const PRESS_MS = 5000;
let line = null;
let lineFrame = null;
let pressedAt = Number.NEGATIVE_INFINITY;

function dropLine() {
  if (line) {
    line.onmessage = null;
    line.close();
  }
  line = null;
}

function takeLine(port) {
  if (!port || lineFrame === frame.value) return;
  dropLine();
  lineFrame = frame.value;
  line = port;
  pressedAt = Number.NEGATIVE_INFINITY;
  port.onmessage = (event) => onLine(readPageMessage(event.data));
}

// Something the person just did inside the page (a click or a key) lets it open a link or an app: the helper said they
// pressed in it a moment ago, the page has the focus, and the browser still counts the press as fresh. The click in
// Mercbot that opened the page is none of these to the helper, however the page takes the focus as it loads.
const justActed = () => Date.now() - pressedAt < PRESS_MS && document.activeElement === frame.value &&
  (!navigator.userActivation || navigator.userActivation.isActive);

function onLine(message) {
  if (!message || props.preview) return;
  if (message.kind === "pressed") pressedAt = Date.now();
  else if (message.kind === "link" && justActed()) window.open(message.href, "_blank", "noopener,noreferrer");
  else if (message.kind === "open-app" && justActed()) emit("open-app", message);
}

function onMessage(event) {
  if (props.preview || !frame.value || event.source !== frame.value.contentWindow || event.origin !== "null") return;
  const message = readPageMessage(event.data);
  if (!message) return;
  if (message.kind === "line") takeLine(event.ports?.[0]);
  else if (message.kind === "height") height.value = message.height;
  else if (message.kind === "ticks") pagesApi.tick(props.botId, props.path, message.items, props.chatId).catch((error) => emit("failure", error));
}

let stopWatching = () => {};
onMounted(() => {
  window.addEventListener("message", onMessage);
  if (!props.preview) {
    load();
    return;
  }
  stopWatching = watchElementVisible(holder.value, (visible) => {
    if (!visible) return;
    stopWatching();
    load();
  });
});
onBeforeUnmount(() => {
  window.removeEventListener("message", onMessage);
  dropLine();
  stopWatching();
});
watch(() => [props.botId, props.chatId, props.path], () => {
  height.value = 0;
  load();
});

defineExpose({ reload: load });
</script>

<template>
  <div ref="holder" class="mb-page-frame" :class="{ 'mb-page-frame--preview': preview }">
    <p v-if="problem" class="mb-page-frame__problem">{{ problem }}</p>
    <iframe
      v-else-if="src"
      ref="frame"
      :key="src"
      class="mb-page-frame__frame"
      :src="src"
      :title="preview ? '' : 'Page'"
      sandbox="allow-scripts"
      credentialless
      referrerpolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'"
      :tabindex="preview ? -1 : undefined"
      :aria-hidden="preview ? 'true' : undefined"
      :style="preview || !height ? undefined : { height: `${height}px` }"
      @load="emit('loaded')"
    />
  </div>
</template>

<style scoped>
.mb-page-frame {
  width: 100%;
}

.mb-page-frame__frame {
  display: block;
  width: 100%;
  height: 70vh;
  min-height: 240px;
  border: 0;
}

/* A card's look at the page's top: the page as it is at 900 px wide, shown at a third of that. */
.mb-page-frame--preview {
  width: 300px;
  height: 160px;
  overflow: hidden;
}

.mb-page-frame--preview .mb-page-frame__frame {
  width: 900px;
  height: 480px;
  min-height: 0;
  transform: scale(0.3333);
  transform-origin: top left;
}

.mb-page-frame__problem {
  margin: 0;
  padding: 24px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 14px;
}
</style>
