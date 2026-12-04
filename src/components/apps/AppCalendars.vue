<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";
import MercbotSwitch from "@/components/mercbot/MercbotSwitch.vue";
import { ICON_PATHS } from "./appRuntime.js";
import { problemWords, providerLogo, syncedWords, useLayerReads, useProviderConnect } from "./layerPart.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A `calendars` part (D-246): the calendars of the home's connected Google, Outlook and CalDAV accounts the app may use, each
// account a card with its provider's logo and address and each calendar a row with its own colour, its name and a switch
// that links it into the home's calendars, or unlinks it (its events stay). A linked one says how its sync stands. What's
// linked is the home's: everyone in it sees it (the owner's rule), which the part says before anything is linked. A
// provider it can't reach says why, with the way to connect an account. Loading draws rows of their final size.
const props = defineProps({
  node: { type: Object, required: true },
  path: { type: String, required: true }
});
/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);

const PROVIDERS = Object.freeze({
  Google: Object.freeze({ plugin: "google-calendar", name: "Google Calendar" }),
  Outlook: Object.freeze({ plugin: "outlook", name: "Outlook" }),
  CalDAV: Object.freeze({ plugin: "caldav", name: "CalDAV calendar" }),
  "Calendar feed": Object.freeze({ plugin: "ics-feed", name: "Calendar feed" })
});
const title = computed(() => String(runtime.evaluate(props.node.title ?? "", {}) || "Your calendars"));
const live = computed(() => runtime.version !== "draft");
const ask = (op, input) => runtime.calendars(props.path, op, input);
const { answer, failed, read, readOn } = useLayerReads(ask, live);
const pending = ref(new Set());

const accounts = computed(() => {
  const grouped = new Map();
  for (const calendar of answer.value?.calendars || []) {
    const key = `${calendar.provider}\n${calendar.account}`;
    if (!grouped.has(key)) grouped.set(key, { key, provider: calendar.provider, account: calendar.account, calendars: [] });
    grouped.get(key).calendars.push(calendar);
  }
  return [...grouped.values()];
});
const problems = computed(() => answer.value?.problems || []);
const nothing = computed(() => answer.value && !accounts.value.length);

/** The part read, and each calendar still being linked read on (a big one comes over several pages). */
async function start() {
  await read();
  for (const calendar of answer.value?.calendars || []) if (calendar.linked && calendar.status && !calendar.status.synced && !calendar.status.problem) void readOn(calendar.linked);
}
onMounted(start);
// Back from connecting an account in another window, the part reads again.
const onFocus = () => {
  if (answer.value) void read();
};
onMounted(() => window.addEventListener("focus", onFocus));
onBeforeUnmount(() => window.removeEventListener("focus", onFocus));

const rowKey = (calendar) => `${calendar.provider}\n${calendar.account}\n${calendar.id}`;
async function toggle(calendar, on) {
  const key = rowKey(calendar);
  if (pending.value.has(key)) return;
  pending.value = new Set([...pending.value, key]);
  try {
    const done = on
      ? await ask("link", { provider: calendar.provider, account: calendar.account, id: calendar.id, name: calendar.name, colour: calendar.colour })
      : await ask("unlink", { id: calendar.linked });
    if (done !== null) {
      await read();
      await runtime.loadAll({ quiet: true });
      if (on && done?.done === false && !done.problem) void readOn(done.id);
    }
  } finally {
    pending.value = new Set([...pending.value].filter((entry) => entry !== key));
  }
}

function statusOf(calendar) {
  const status = calendar.status;
  if (!status) return { text: calendar.primary ? "Main calendar" : "", tone: "" };
  if (status.problem) return { text: status.problem, tone: "error" };
  const synced = status.synced ? syncedWords(status.synced) : "Linking…";
  const counted = `${status.eventsIn} ${status.eventsIn === 1 ? "event" : "events"}`;
  return { text: `${synced} · ${counted} · ${status.live ? "Live" : status.liveProblem || "Every 15 minutes"}`, tone: status.liveProblem ? "warning" : "" };
}
/** New events made anywhere in the home go to this linked calendar first (D-253), one for the home; or, `off`, to none. */
async function newEventsTo(calendar, on = true) {
  const key = rowKey(calendar);
  if (pending.value.has(key)) return;
  pending.value = new Set([...pending.value, key]);
  try {
    if ((await ask("newEvents", { id: on ? calendar.linked : "" })) !== null) await read();
  } finally {
    pending.value = new Set([...pending.value].filter((entry) => entry !== key));
  }
}
const connect = useProviderConnect(PROVIDERS);
</script>

<template>
  <section class="app-calendars" :aria-label="title">
    <div class="app-calendars__head">
      <v-icon :icon="ICON_PATHS.calendar" size="20" aria-hidden="true" />
      <h3 class="app-calendars__title">{{ title }}</h3>
    </div>
    <p class="app-calendars__note">Calendars you link here come into this app with their events, and everyone in the home sees them.</p>

    <p v-if="!live" class="app-calendars__note">Publish the app to link calendars.</p>
    <v-alert v-else-if="failed" type="error" variant="tonal" density="compact">
      Your calendars couldn't be read.
      <template #append><v-btn variant="text" size="small" @click="read">Try again</v-btn></template>
    </v-alert>
    <div v-else-if="!answer" class="app-calendars__card" aria-busy="true">
      <div v-for="index in 3" :key="index" class="app-calendars__row">
        <v-skeleton-loader type="avatar" width="12" height="12" class="app-calendars__dot" />
        <v-skeleton-loader type="text" class="app-calendars__grow" />
        <v-skeleton-loader type="button" width="44" />
      </div>
    </div>
    <template v-else>
      <div v-for="group in accounts" :key="group.key" class="app-calendars__card">
        <div class="app-calendars__account">
          <img :src="providerLogo(PROVIDERS[group.provider].plugin)" alt="" width="20" height="20">
          <span class="app-calendars__address">{{ group.account }}</span>
          <span class="app-calendars__provider">{{ PROVIDERS[group.provider].name }}</span>
        </div>
        <div v-for="calendar in group.calendars" :key="rowKey(calendar)" class="app-calendars__row">
          <span class="app-calendars__dot" :style="calendar.colour ? { background: calendar.colour } : null" aria-hidden="true" />
          <span class="app-calendars__words">
            <span class="app-calendars__name">{{ calendar.name }}</span>
            <span v-if="statusOf(calendar).text" :class="['app-calendars__status', statusOf(calendar).tone && `app-calendars__status--${statusOf(calendar).tone}`]">
              {{ statusOf(calendar).text }}
            </span>
            <span v-if="calendar.linked && calendar.status?.newEvents" class="app-calendars__new">
              <v-icon :icon="ICON_PATHS.check" size="14" aria-hidden="true" />New events go here
              <button
                type="button"
                class="app-calendars__choose"
                :aria-label="`Stop putting new events in ${calendar.name}`"
                :disabled="pending.has(rowKey(calendar))"
                @click="newEventsTo(calendar, false)"
              >
                Stop
              </button>
            </span>
            <button
              v-else-if="calendar.linked && calendar.writable"
              type="button"
              class="app-calendars__choose"
              :disabled="pending.has(rowKey(calendar))"
              @click="newEventsTo(calendar)"
            >
              Put new events here
            </button>
          </span>
          <MercbotSwitch
            :model-value="Boolean(calendar.linked)"
            :label="calendar.linked ? `Unlink ${calendar.name}` : `Link ${calendar.name}`"
            :disabled="pending.has(rowKey(calendar))"
            @update:model-value="toggle(calendar, $event)"
          />
        </div>
      </div>
      <div v-for="problem in problems" :key="problem.provider" class="app-calendars__card app-calendars__problem">
        <span class="app-calendars__words">
          <span class="app-calendars__name">{{ PROVIDERS[problem.provider].name }}</span>
          <span class="app-calendars__status">{{ problemWords(problem, PROVIDERS[problem.provider].name).text }}</span>
        </span>
        <MercbotPill v-if="problemWords(problem, PROVIDERS[problem.provider].name).connect" @click="connect(problem.provider)">
          Connect {{ PROVIDERS[problem.provider].name }}
        </MercbotPill>
      </div>
      <p v-if="nothing && !problems.length" class="app-calendars__note">No calendar account is connected yet.</p>
    </template>
  </section>
</template>

<style scoped>
.app-calendars {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}
.app-calendars__head {
  display: flex;
  align-items: center;
  gap: 8px;
  color: rgb(var(--v-theme-on-surface));
}
.app-calendars__title {
  margin: 0;
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
}
.app-calendars__note {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-calendars__card {
  display: flex;
  flex-direction: column;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  overflow: hidden;
}
.app-calendars__account {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}
.app-calendars__address {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
}
.app-calendars__provider {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-calendars__row,
.app-calendars__problem {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 8px 16px;
}
.app-calendars__row + .app-calendars__row {
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
}
.app-calendars__dot {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: rgb(var(--v-theme-primary));
}
.app-calendars__words,
.app-calendars__grow {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.app-calendars__name {
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface));
}
.app-calendars__status {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-calendars__new,
.app-calendars__choose {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: flex-start;
  margin-top: 2px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-primary));
}
.app-calendars__choose {
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  font-weight: 600;
  cursor: pointer;
}
.app-calendars__choose:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}
.app-calendars__choose:disabled {
  opacity: 0.38;
  cursor: default;
}
.app-calendars__status--error {
  color: rgb(var(--v-theme-error));
}
.app-calendars__status--warning {
  color: rgb(var(--v-theme-warning));
}
</style>
