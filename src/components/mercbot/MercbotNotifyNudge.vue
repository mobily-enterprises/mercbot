<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotPill from "./MercbotPill.vue";
import { accountApi } from "./accountApi.js";
import { notificationsOutcome, useAppInstall } from "./appInstall.js";
import { runsInNativeApp } from "./nativeApp.js";
import { MERCBOT_CHAT_KEY, NO_SHELL_HOLDS } from "./shellChat.js";
import {
  askedThisVisit, dismissedAt, notificationsChanged, notifyNudge, nudgeFor, rememberAsked, rememberDismissed
} from "./notifyNudge.js";

// While notifications are off on this device (notifyNudge.js): the question as soon as the signed-in person opens
// Mercbot, then the bar at the top of the shell, back an hour after it's put away, until they're on here or the person
// says not to remind them (Your account → Notifications). The question waits while a dialog of a part of the shell is
// open (shellChat.js held: a copy's own first windows), and the apps tour waits for the question (notifyNudge.asking).
const emit = defineEmits(["failure"]);
const app = useAppInstall();
/** @type {import("./shellChat.js").ShellChat} */
const shell = inject(MERCBOT_CHAT_KEY, NO_SHELL_HOLDS);

// What the server says (GET /api/push): whether it sends any, its key, and the devices it keeps for this person, and
// whether one of them is this device.
const push = ref(null);
const registered = ref(false);
const permission = ref(globalThis.Notification ? globalThis.Notification.permission : "unsupported");
const now = ref(Date.now());
const asked = ref(askedThisVisit());
const putAwayAt = ref(dismissedAt());
const busy = ref(false);
// This device looked at once, whatever the answer: until then the question may still come.
const looked = ref(false);

async function look() {
  try {
    const answer = await accountApi.push();
    registered.value = Boolean(await app.thisDeviceIn(answer.devices).catch(() => ""));
    permission.value = await app.permission();
    push.value = answer;
  } catch {
    // Without the server's answer there's nothing to say yet; the next look tries again.
  }
  looked.value = true;
  now.value = Date.now();
}

const nudge = computed(() => nudgeFor({
  enabled: Boolean(push.value?.enabled),
  supported: app.pushSupported.value,
  needsInstall: app.needsInstallForPush.value,
  permission: permission.value,
  registered: registered.value,
  noReminders: notifyNudge.noReminders,
  asked: asked.value,
  dismissedAt: putAwayAt.value,
  now: now.value,
  framed: app.state.framed,
  held: shell.held()
}));

// The question, in Mercbot's dialog frame (docs/ui-style.md, section 6), which gives the focus back as it closes.
const asking = computed(() => nudge.value.ask);
watch(() => asking.value || (!looked.value && !asked.value), (waits) => { notifyNudge.asking = waits; }, { immediate: true, flush: "sync" });

/** Not now: the question goes for this visit, and the bar for an hour. */
function notNow() {
  rememberAsked();
  asked.value = true;
  rememberDismissed();
  putAwayAt.value = Date.now();
}

/** The bar put away: back in an hour. */
function putAway() {
  rememberDismissed();
  putAwayAt.value = Date.now();
}

/** Turn on: the browser's own question (this click is the gesture it needs), then this device is kept. */
async function turnOn() {
  rememberAsked();
  asked.value = true;
  busy.value = true;
  try {
    const words = notificationsOutcome(await app.allowNotifications());
    if (words) emit("failure", Object.assign(new Error(words), { said: words }));
  } catch (error) {
    emit("failure", error);
  } finally {
    busy.value = false;
    notificationsChanged();
  }
}

/** On an iPhone or iPad: how to put Mercbot on the Home Screen, where notifications work. */
function showHow() {
  rememberAsked();
  asked.value = true;
  app.openGuide();
}

const words = computed(() => ({
  turnOn: "Notifications are off on this device: you won't know when someone messages you or a bot needs you.",
  install: "To get notifications on this iPhone or iPad, add Mercbot to your Home Screen and open it from there.",
  blocked: runsInNativeApp()
    ? "Notifications are blocked for Mercbot on this phone, so you won't know when someone messages you. Only the phone's Settings can allow them again."
    : "Notifications are blocked for Mercbot in this browser, so you won't know when someone messages you. Only the browser can allow them again."
}[nudge.value.what] || ""));

// Looked at again as it opens, when this device's notifications change, when Mercbot comes back to the front, and every
// minute (the bar's hour, and a permission given in the browser's settings meanwhile).
let timer = 0;
const onVisible = () => document.visibilityState === "visible" && look();
watch(() => notifyNudge.changes, look);
onMounted(() => {
  look();
  timer = window.setInterval(() => {
    now.value = Date.now();
    app.permission().then((answer) => { permission.value = answer; }, () => {});
  }, 60 * 1000);
  document.addEventListener("visibilitychange", onVisible);
});
onBeforeUnmount(() => {
  notifyNudge.asking = false;
  window.clearInterval(timer);
  document.removeEventListener("visibilitychange", onVisible);
});
</script>

<template>
  <div v-if="nudge.bar" class="mb-notify-bar bg-error-container" role="status" data-testid="notify-bar">
    <p class="mb-notify-bar__words mb-text-13">{{ words }}</p>
    <div class="mb-notify-bar__actions">
      <MercbotPill v-if="nudge.what === 'turnOn'" v-pending="busy" tone="dark" @click="turnOn">{{ busy ? "Turning on…" : "Turn on" }}</MercbotPill>
      <MercbotPill v-else-if="nudge.what === 'install'" tone="dark" @click="showHow">Show me how</MercbotPill>
      <MercbotPill v-else-if="nudge.what === 'blocked'" tone="dark" data-testid="notify-unblock" @click="app.openUnblockGuide()">Show me how</MercbotPill>
      <MercbotIconButton icon="$close" label="Remind me in an hour" tone="bare" size="small" @click="putAway" />
    </div>
  </div>

  <MercbotDialogFrame
    :open="asking"
    :title="nudge.what === 'install' ? 'Get notifications on this device' : 'Turn on notifications'"
    :frame="{ 'data-testid': 'notify-ask' }"
    scrim="scrim"
    :opacity="0.5"
    @close="notNow"
  >
    <p class="mb-notify-ask__line">
      Mercbot tells you on this device when someone messages you, a bot has news or needs you.
      <template v-if="nudge.what === 'install'">On an iPhone or iPad, that works once Mercbot is on your Home Screen.</template>
      Without notifications, you won't know until you open Mercbot.
    </p>
    <template #actions>
      <MercbotPill @click="notNow">Not now</MercbotPill>
      <MercbotPill v-if="nudge.what === 'install'" tone="dark" @click="showHow">Show me how</MercbotPill>
      <MercbotPill v-else v-pending="busy" tone="dark" @click="turnOn">{{ busy ? "Turning on…" : "Turn on" }}</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
/* First in the shell's column (MercbotShell.css), above its frame, wherever the shell places this. */
.mb-notify-bar {
  order: -1;
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: max(8px, env(safe-area-inset-top)) 12px 8px 16px;
  color: rgb(var(--v-theme-on-error-container));
}

.mb-notify-bar__words {
  flex: 1 1 240px;
  margin: 0;
}

.mb-notify-bar__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.mb-notify-ask__line {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
