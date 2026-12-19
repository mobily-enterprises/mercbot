<script setup>
import { computed, onMounted, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotPill from "./MercbotPill.vue";
import MercbotSettingsSelect from "./MercbotSettingsSelect.vue";
import MercbotSwitch from "./MercbotSwitch.vue";
import { accountApi, saidByServer } from "./accountApi.js";
import { notificationsOutcome, useAppInstall } from "./appInstall.js";
import { runsInNativeApp } from "./nativeApp.js";
import { currentTimeZone } from "./shellPreferences.js";
import { notificationsChanged, notifyNudge, setNoReminders } from "./notifyNudge.js";

// Your account → Notifications (D-133; in General until the UX pass, then a Settings section until it moved to the person's own page): this device allowed or not, which news notifies the person (a routine's
// or watch's result, a bot waiting for them, messages and mentions), whether the message's text shows, quiet hours,
// the devices that receive them, and a test notification. Muted chats never notify. Each change saves at once. A test
// notification and a device's Remove are sent once: the button is pending (v-pending) and says so until the answer.
const emit = defineEmits(["notify"]);
const app = useAppInstall();

// What the server keeps (GET /api/push), and which of the devices it lists is this one.
const push = ref(null);
// Why the settings couldn't be read (the shared rule), or "".
const loadFailed = ref("");
const thisDeviceId = ref("");
const busy = ref(false);
// What went wrong last, in the person's words, under the card, until the next change is made.
const problem = ref("");
// This device's permission, as the browser or, inside a phone app, the phone says it (appInstall.js permission).
const permission = ref(globalThis.Notification ? globalThis.Notification.permission : "unsupported");
// Inside a phone app: notifications are the phone's own, allowed again in its Settings, and there is no test (a test
// notification is shown by the browser's service worker, which the app doesn't have).
const inPhoneApp = runsInNativeApp();

async function load() {
  loadFailed.value = "";
  try {
    const read = await accountApi.push();
    thisDeviceId.value = await app.thisDeviceIn(read.devices);
    permission.value = await app.permission();
    push.value = read;
    // The question and the bar at the top follow this device's notifications as they change here.
    notificationsChanged();
  } catch (error) {
    loadFailed.value = saidByServer(error, "Notification settings didn't load.");
  }
}
onMounted(load);

const thisDevice = computed(() => push.value?.devices.find((device) => device.id === thisDeviceId.value) || null);
// Why this device can't have notifications, in the person's words, or "" when it can.
const blocker = computed(() => {
  if (!push.value) return "";
  if (!push.value.enabled) return "Notifications aren't set up on this copy of Mercbot.";
  if (app.needsInstallForPush.value) return "On an iPhone or iPad, notifications work once Mercbot is on your Home Screen.";
  if (!app.pushSupported.value) return "This browser doesn't show notifications.";
  if (permission.value === "denied") {
    return inPhoneApp
      ? "Notifications are blocked for Mercbot on this phone. Only the phone's Settings can allow them again."
      : "Notifications are blocked for Mercbot in this browser. Only the browser can allow them again.";
  }
  return "";
});

// "Do not remind me about notifications being off" (notifyNudge.js): the one thing that silences the question as Mercbot
// opens and the bar at the top, on this device.
const noReminders = computed({
  get: () => notifyNudge.noReminders,
  set: (on) => setNoReminders(on)
});

const allowed = computed({
  get: () => Boolean(thisDevice.value),
  set: (on) => (on ? allow() : stop())
});

async function allow() {
  busy.value = true;
  problem.value = "";
  try {
    const outcome = await app.allowNotifications();
    if (outcome === "allowed") emit("notify", "Notifications are on for this device");
    problem.value = notificationsOutcome(outcome);
    await load();
  } catch (error) {
    problem.value = saidByServer(error, "Notifications couldn't be turned on. Try again.");
  } finally {
    busy.value = false;
  }
}

async function stop() {
  busy.value = true;
  problem.value = "";
  try {
    await app.stopNotifications(thisDevice.value?.id);
    await load();
  } catch (error) {
    problem.value = saidByServer(error, "Notifications couldn't be turned off. Try again.");
  } finally {
    busy.value = false;
  }
}

const testing = ref(false);
async function test() {
  if (testing.value) return;
  testing.value = true;
  problem.value = "";
  try {
    if (await app.testNotification()) emit("notify", "Test notification sent");
    else problem.value = "Turn notifications on for this device first.";
  } catch {
    problem.value = "The test notification didn't show. Try again.";
  } finally {
    testing.value = false;
  }
}

// The device being removed, by id, or "".
const forgetting = ref("");
async function forget(device) {
  if (forgetting.value) return;
  forgetting.value = device.id;
  problem.value = "";
  try {
    // This device's own Remove unsubscribes this browser too, so it reads both again; another device's answer is
    // already what the server keeps (GET /api/push's shape).
    if (device.id === thisDevice.value?.id) {
      await app.stopNotifications(device.id);
      await load();
    } else push.value = await accountApi.removePushDevice(device.id);
  } catch (error) {
    problem.value = saidByServer(error, "That device couldn't be removed. Try again.");
  } finally {
    forgetting.value = "";
  }
}

/**
 * Saves a change to the settings, showing it at once and going back to what the server kept if it refuses it. push-core
 * keeps the settings whole, so one save goes at a time, with the settings as they stand when it goes: a change made
 * while one is on its way is sent once it's answered, so an older save never lands after a newer one and undoes it.
 */
let saving = false;
async function save(changes) {
  let kept = push.value.settings;
  push.value = { ...push.value, settings: { ...push.value.settings, ...changes } };
  problem.value = "";
  if (saving) return;
  saving = true;
  try {
    for (let sent = null; sent !== push.value.settings;) {
      sent = push.value.settings;
      kept = await accountApi.savePushSettings(sent);
    }
    push.value = { ...push.value, settings: kept };
  } catch (error) {
    push.value = { ...push.value, settings: kept };
    problem.value = saidByServer(error, "That setting couldn't be saved. Try again.");
  } finally {
    saving = false;
  }
}
const setting = (key) => computed({
  get: () => Boolean(push.value?.settings[key]),
  set: (value) => save({ [key]: value })
});
const results = setting("results");
const waiting = setting("waiting");
const messages = setting("messages");
const showText = setting("showText");

// Quiet hours: on with 22:00 to 07:00 unless changed, in the person's time zone.
const TIMES = Array.from({ length: 48 }, (_, index) => {
  const value = `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`;
  const label = new Date(`2000-01-01T${value}:00`).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return { value, label };
});
const quiet = computed({
  get: () => Boolean(push.value?.settings.quietFrom && push.value?.settings.quietTo),
  set: (on) => save(on ? { quietFrom: "22:00", quietTo: "07:00", timeZone: currentTimeZone() } : { quietFrom: null, quietTo: null })
});
const quietTime = (key) => computed({
  get: () => push.value?.settings[key] || "",
  set: (value) => save({ [key]: value, timeZone: currentTimeZone() })
});
const quietFrom = quietTime("quietFrom");
const quietTo = quietTime("quietTo");

const added = (device) => new Date(device.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
</script>

<template>
  <p class="mb-set-group">Notifications</p>
  <div class="mb-set-card">
    <div v-if="loadFailed" class="mb-set-row">
      <span class="mb-set-row__text"><span class="mb-set-row__description">{{ loadFailed }}</span></span>
      <MercbotPill @click="load">Try again</MercbotPill>
    </div>
    <div v-else-if="!push" aria-busy="true" aria-label="Loading notification settings">
      <v-skeleton-loader v-for="row in 4" :key="row" type="list-item-two-line" class="mb-set-row" />
    </div>
    <template v-else>
      <div class="mb-set-row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">Notifications on this device</span>
          <span class="mb-set-row__description">{{ blocker || "Results, questions and messages while Mercbot is closed." }}</span>
        </span>
        <MercbotPill v-if="app.needsInstallForPush.value && push.enabled" @click="app.openGuide()">Show me how</MercbotPill>
        <MercbotPill v-else-if="permission === 'denied' && push.enabled && app.pushSupported.value" @click="app.openUnblockGuide()">Show me how</MercbotPill>
        <MercbotSwitch v-else-if="!blocker" v-model="allowed" label="Notifications on this device" :disabled="busy" />
      </div>
      <div v-if="push.enabled && !thisDevice" class="mb-set-row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">Do not remind me about notifications being off</span>
          <span class="mb-set-row__description">No question as Mercbot opens, and no bar at the top, on this device.</span>
        </span>
        <MercbotSwitch v-model="noReminders" label="Do not remind me about notifications being off" />
      </div>
      <div v-if="thisDevice && !inPhoneApp" class="mb-set-row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__label">Test</span>
          <span class="mb-set-row__description">Shows a notification here now.</span>
        </span>
        <MercbotPill v-pending="testing" @click="test">{{ testing ? "Sending…" : "Send a test notification" }}</MercbotPill>
      </div>
      <template v-if="push.enabled">
        <div class="mb-set-row">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">Routine and watch results</span>
            <span class="mb-set-row__description">When a routine or a watch your bot runs for you has something.</span>
          </span>
          <MercbotSwitch v-model="results" label="Routine and watch results" />
        </div>
        <div class="mb-set-row">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">A bot is waiting for you</span>
            <span class="mb-set-row__description">A question, an approval, a draft to check or an account to connect.</span>
          </span>
          <MercbotSwitch v-model="waiting" label="A bot is waiting for you" />
        </div>
        <div class="mb-set-row">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">Messages and mentions</span>
            <span class="mb-set-row__description">Your chats with a bot, direct messages, and rooms when someone mentions you.</span>
          </span>
          <MercbotSwitch v-model="messages" label="Messages and mentions" />
        </div>
        <div class="mb-set-row">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">Show message text</span>
            <span class="mb-set-row__description">Off, a notification says only who it's from, not what it says.</span>
          </span>
          <MercbotSwitch v-model="showText" label="Show message text" />
        </div>
        <div class="mb-set-row mb-notify__quiet">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">Quiet hours</span>
            <span class="mb-set-row__description">No notifications between these times. Nothing is lost: it's all in Mercbot.</span>
          </span>
          <template v-if="quiet">
            <MercbotSettingsSelect v-model="quietFrom" label="Quiet from" :options="TIMES" :width="110" />
            <span class="mb-notify__to">to</span>
            <MercbotSettingsSelect v-model="quietTo" label="Quiet until" :options="TIMES" :width="110" />
          </template>
          <MercbotSwitch v-model="quiet" label="Quiet hours" />
        </div>
        <div v-for="device in push.devices" :key="device.id" class="mb-set-row">
          <span class="mb-set-row__text">
            <span class="mb-set-row__label">{{ device.label }}<span v-if="device.id === thisDevice?.id" class="mb-notify__this"> · This device</span></span>
            <span class="mb-set-row__description">Added {{ added(device) }}</span>
          </span>
          <MercbotPill v-pending="forgetting === device.id" :aria-label="`Remove ${device.label}`" @click="forget(device)">
            {{ forgetting === device.id ? "Removing…" : "Remove" }}
          </MercbotPill>
        </div>
      </template>
    </template>
  </div>
  <p v-if="problem" class="mb-set-caption mb-notify__problem" role="alert">{{ problem }}</p>
  <p v-if="push?.enabled" class="mb-set-caption">Muted chats never notify. A notification goes only if you haven't read the chat in Mercbot by then.</p>
</template>

<style scoped>
.mb-notify__quiet {
  flex-wrap: wrap;
}

.mb-notify__to {
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-notify__problem {
  color: rgb(var(--v-theme-error));
}

.mb-notify__this {
  color: rgb(var(--v-theme-primary));
}
</style>
