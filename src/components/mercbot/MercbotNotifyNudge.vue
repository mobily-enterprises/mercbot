<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { accountApi } from "./accountApi.js";
import { notificationsOutcome, useAppInstall } from "./appInstall.js";
import {
  askedThisVisit, dismissedAt, notificationsChanged, notifyNudge, nudgeFor, rememberAsked, rememberDismissed
} from "./notifyNudge.js";
import { useReturnFocus } from "./useReturnFocus.js";

// While notifications are off on this device (notifyNudge.js): the question as soon as the signed-in person opens
// Mercbot, then the bar at the top of the shell, back an hour after it's put away, until they're on here or the person
// says not to remind them (Settings → General → Notifications).
const emit = defineEmits(["failure"]);
const app = useAppInstall();

// What the server says (GET /push): whether it sends any, its key, and the devices it keeps for this person.
const push = ref(null);
const endpoint = ref("");
const permission = ref(globalThis.Notification ? globalThis.Notification.permission : "unsupported");
const now = ref(Date.now());
const asked = ref(askedThisVisit());
const putAwayAt = ref(dismissedAt());
const busy = ref(false);

async function look() {
  try {
    const [answer, subscription] = await Promise.all([accountApi.push(), app.currentSubscription().catch(() => null)]);
    push.value = answer;
    endpoint.value = subscription?.endpoint || "";
  } catch {
    // Without the server's answer there's nothing to say yet; the next look tries again.
  }
  permission.value = globalThis.Notification ? globalThis.Notification.permission : "unsupported";
  now.value = Date.now();
}

const nudge = computed(() => nudgeFor({
  enabled: Boolean(push.value?.enabled),
  supported: app.pushSupported.value,
  needsInstall: app.needsInstallForPush.value,
  permission: permission.value,
  registered: Boolean(endpoint.value) && Boolean(push.value?.devices.some((device) => device.endpoint === endpoint.value)),
  noReminders: notifyNudge.noReminders,
  asked: asked.value,
  dismissedAt: putAwayAt.value,
  now: now.value,
  framed: app.state.framed
}));

const asking = computed({
  get: () => nudge.value.ask,
  set: (open) => !open && notNow()
});
useReturnFocus(asking);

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
    const words = notificationsOutcome(await app.allowNotifications(push.value.publicKey));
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
  blocked: "Notifications are blocked for Mercbot in this browser, so you won't know when someone messages you. Only the browser can allow them again."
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
    permission.value = globalThis.Notification ? globalThis.Notification.permission : "unsupported";
  }, 60 * 1000);
  document.addEventListener("visibilitychange", onVisible);
});
onBeforeUnmount(() => {
  window.clearInterval(timer);
  document.removeEventListener("visibilitychange", onVisible);
});
</script>

<template>
  <div v-if="nudge.bar" class="mb-notify-bar bg-error-container" role="status" data-testid="notify-bar">
    <p class="mb-notify-bar__words mb-text-14">{{ words }}</p>
    <div class="mb-notify-bar__actions">
      <v-btn v-if="nudge.what === 'turnOn'" variant="flat" color="error" size="small" :loading="busy" @click="turnOn">Turn on</v-btn>
      <v-btn v-else-if="nudge.what === 'install'" variant="flat" color="error" size="small" @click="showHow">Show me how</v-btn>
      <v-btn v-else-if="nudge.what === 'blocked'" variant="flat" color="error" size="small" data-testid="notify-unblock" @click="app.openUnblockGuide()">Show me how</v-btn>
      <v-btn icon="$close" variant="text" size="small" aria-label="Remind me in an hour" @click="putAway" />
    </div>
  </div>

  <v-dialog v-model="asking" width="400" scrim="scrim" :opacity="0.5" aria-label="Turn on notifications">
    <div class="mb-notify-ask" data-testid="notify-ask">
      <p class="mb-notify-ask__title">
        {{ nudge.what === "install" ? "Get notifications on this device" : "Turn on notifications" }}
      </p>
      <p class="mb-notify-ask__line">
        Mercbot tells you on this device when someone messages you, a bot has news or needs you.
        <template v-if="nudge.what === 'install'">On an iPhone or iPad, that works once Mercbot is on your Home Screen.</template>
        Without notifications, you won't know until you open Mercbot.
      </p>
      <div class="mb-notify-ask__actions">
        <v-btn variant="text" @click="notNow">Not now</v-btn>
        <v-btn v-if="nudge.what === 'install'" variant="flat" color="primary" @click="showHow">Show me how</v-btn>
        <v-btn v-else variant="flat" color="primary" :loading="busy" @click="turnOn">Turn on</v-btn>
      </div>
    </div>
  </v-dialog>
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

.mb-notify-ask {
  padding: 24px;
  border-radius: 28px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
}

.mb-notify-ask__title {
  margin: 0 0 12px;
  font-size: 22px;
  line-height: 28px;
}

.mb-notify-ask__line {
  margin: 0 0 20px;
  font-size: 14px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-notify-ask__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
