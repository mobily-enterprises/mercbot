<script setup>
import { computed, inject, onMounted, useId } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotSwitch from "@/components/mercbot/MercbotSwitch.vue";
import { ICON_PATHS } from "./appRuntime.js";
import { byAccount, cardsOf, keeperOf, problemWords, rowLines, switchLabel, syncedWords, useLayerReads, usePendingRows, useProviderConnect, useProviderLogos } from "./layerPart.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A `calendars` part (D-246): the calendars of the home's connected Google, Outlook and CalDAV accounts the app may use, each
// account a card with its provider's logo and address and each calendar a row with its own colour, its name and a switch
// that links it into the home's calendars, or unlinks it (its events stay). A linked one says how its sync stands. What's
// linked is the home's: everyone in it sees it (the owner's rule), which the part says before anything is linked. A
// provider it can't reach says why, with the way to connect an account. Loading draws rows of their final size. Its rows
// are an app's list items (docs/ui-style.md, section 6: 15px names, 14px supporting text, 56, 72 or 88px by their lines)
// and its buttons Material 3's, as every part's in an app's area.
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
const { answer, failed, read, readOn, retrying, retry } = useLayerReads(ask, live);
const { pending, whilePending } = usePendingRows();

const accounts = computed(() => byAccount(answer.value?.calendars || [], "calendars"));
/** Each account's card, then each provider it can't reach with the linked calendars still listed under it. */
const cards = computed(() => cardsOf(answer.value, "calendars"));
/** Who keeps a linked calendar, for the person using the part: read-only, with the reason beside it, when not theirs. */
const keeper = (calendar) => keeperOf(calendar.status, runtime.people, "events");
const reasonId = `${useId()}-keeper`;
const problems = computed(() => answer.value?.problems || []);
const nothing = computed(() => answer.value && !accounts.value.length);

/** The part read, and each calendar still being linked read on (a big one comes over several pages). */
async function start() {
  await read();
  for (const calendar of answer.value?.calendars || []) if (calendar.linked && calendar.status && !calendar.status.synced && !calendar.status.problem) void readOn(calendar.linked);
}
onMounted(start);

const rowKey = (calendar) => `${calendar.provider}\n${calendar.account}\n${calendar.id}`;
const toggle = (calendar, on) => whilePending(rowKey(calendar), async () => {
  const done = on
    ? await ask("link", { provider: calendar.provider, account: calendar.account, id: calendar.id, name: calendar.name, colour: calendar.colour })
    : await ask("unlink", { id: calendar.linked });
  if (done === null) return;
  await read();
  await runtime.loadAll({ quiet: true });
  if (on && done?.done === false && !done.problem) void readOn(done.id);
});

function statusOf(calendar) {
  const status = calendar.status;
  if (!status) return { text: calendar.primary ? "Main calendar" : "", tone: "" };
  if (status.problem) return { text: status.problem, tone: "error" };
  const synced = status.synced ? syncedWords(status.synced) : "Linking…";
  const counted = `${status.eventsIn} ${status.eventsIn === 1 ? "event" : "events"}`;
  return { text: `${synced} · ${counted} · ${status.live ? "Live" : status.liveProblem || "Every 15 minutes"}`, tone: status.liveProblem ? "warning" : "" };
}
/** New events made anywhere in the home go to this linked calendar first (D-253), one for the home; or, `off`, to none. */
const newEventsTo = (calendar, on = true) => whilePending(rowKey(calendar), async () => {
  if ((await ask("newEvents", { id: on ? calendar.linked : "" })) !== null) await read();
});
const connect = useProviderConnect(PROVIDERS);
const logos = useProviderLogos();
const labelOf = (calendar) => switchLabel(calendar.linked, calendar.name, calendar.account);
/** A card's name, as a screen reader says the group: its account and provider, or the provider it can't reach. */
const cardName = (group) => (group.problem ? PROVIDERS[group.provider].name : `${group.account}, ${PROVIDERS[group.provider].name}`);
/** A row's lines (its name, its status, its New events line), for the list item's height. */
const linesOf = (calendar) => rowLines(statusOf(calendar).text, keeper(calendar).words, calendar.linked && (calendar.status?.newEvents || (calendar.writable && keeper(calendar).mine)));
</script>

<template>
  <section class="app-layer" :aria-label="title">
    <div class="app-layer__head">
      <v-icon :icon="ICON_PATHS.calendar" size="20" aria-hidden="true" />
      <h3 class="app-layer__title">{{ title }}</h3>
    </div>
    <p class="app-layer__note">Calendars you link here come into this app with their events, and everyone in the home sees them.</p>

    <p v-if="!live" class="app-layer__note">Publish the app to link calendars.</p>
    <v-alert v-else-if="failed" type="error" variant="tonal" density="compact">
      Your calendars couldn't be read.
      <template #append><v-btn v-pending="retrying" variant="text" size="small" @click="retry">{{ retrying ? "Trying again…" : "Try again" }}</v-btn></template>
    </v-alert>
    <div v-else-if="!answer" class="app-layer__card" role="status" aria-busy="true">
      <!-- Rows of the final rows' sizes (the account's, then the calendars'), so nothing moves when they arrive. -->
      <div class="app-layer__account app-layer__placeholder app-layer__placeholder--account" aria-hidden="true">
        <span class="app-layer__bone app-layer__bone--logo" />
        <span class="app-layer__bone app-layer__bone--line" />
      </div>
      <!-- An account's main calendar first, with its "Main calendar" line, then its others. -->
      <div v-for="index in 3" :key="index" :class="['app-layer__row', 'app-layer__placeholder', `app-layer__row--${index === 1 ? 'two' : 'one'}`]" aria-hidden="true">
        <span class="app-layer__lead"><span class="app-layer__bone app-layer__bone--dot" /></span>
        <span class="app-layer__bone app-layer__bone--line" />
        <span class="app-layer__bone app-layer__bone--switch" />
      </div>
      <span class="d-sr-only">Reading your calendars…</span>
    </div>
    <template v-else>
      <div v-for="(group, groupIndex) in cards" :key="group.key" class="app-layer__card" role="group" :aria-label="cardName(group)">
        <div v-if="!group.problem" class="app-layer__account">
          <img
            v-if="logos.src(PROVIDERS[group.provider].plugin)"
            :src="logos.src(PROVIDERS[group.provider].plugin)"
            alt=""
            width="20"
            height="20"
            @error="logos.failed(PROVIDERS[group.provider].plugin)"
          >
          <v-icon v-else :icon="ICON_PATHS.calendar" size="20" aria-hidden="true" />
          <span class="app-layer__address">{{ group.account }}</span>
          <span class="app-layer__provider">{{ PROVIDERS[group.provider].name }}</span>
        </div>
        <div v-else class="app-layer__problem">
          <span class="app-layer__words">
            <span class="app-layer__name">{{ PROVIDERS[group.provider].name }}</span>
            <span class="app-layer__status">{{ problemWords(group.problem, PROVIDERS[group.provider].name).text }}</span>
          </span>
          <v-btn v-if="problemWords(group.problem, PROVIDERS[group.provider].name).connect" variant="tonal" color="primary" @click="connect(group.provider)">
            Connect {{ PROVIDERS[group.provider].name }}
          </v-btn>
        </div>
        <div v-for="(calendar, index) in group.calendars" :key="rowKey(calendar)" :class="['app-layer__row', `app-layer__row--${linesOf(calendar)}`]">
          <span class="app-layer__lead" aria-hidden="true">
            <span class="app-layer__dot" :style="calendar.colour ? { background: calendar.colour } : null" />
          </span>
          <span class="app-layer__words">
            <span class="app-layer__name">{{ calendar.name }}</span>
            <span v-if="statusOf(calendar).text" :class="['app-layer__status', statusOf(calendar).tone && `app-layer__status--${statusOf(calendar).tone}`]">
              {{ statusOf(calendar).text }}
            </span>
            <span v-if="keeper(calendar).words" :id="`${reasonId}-${groupIndex}-${index}`" class="app-layer__status">{{ keeper(calendar).words }}</span>
            <span v-if="calendar.linked && calendar.status?.newEvents" class="app-layer__new">
              <span class="app-layer__new-words"><v-icon :icon="ICON_PATHS.check" size="16" aria-hidden="true" />New events go here</span>
              <v-btn
                v-if="keeper(calendar).mine"
                v-pending="pending.has(rowKey(calendar))"
                variant="text"
                color="primary"
                density="compact"
                class="app-layer__choose"
                :aria-label="`Stop putting new events in ${calendar.name}`"
                @click="newEventsTo(calendar, false)"
              >
                Stop
              </v-btn>
            </span>
            <v-btn
              v-else-if="calendar.linked && calendar.writable && keeper(calendar).mine"
              v-pending="pending.has(rowKey(calendar))"
              variant="text"
              color="primary"
              density="compact"
              class="app-layer__choose app-layer__choose--alone"
              :aria-label="`Put new events here: ${calendar.name}`"
              @click="newEventsTo(calendar)"
            >
              Put new events here
            </v-btn>
          </span>
          <MercbotSwitch
            :model-value="Boolean(calendar.linked)"
            :label="labelOf(calendar)"
            :disabled="pending.has(rowKey(calendar)) || !keeper(calendar).mine"
            :aria-describedby="keeper(calendar).mine ? undefined : `${reasonId}-${groupIndex}-${index}`"
            @update:model-value="toggle(calendar, $event)"
          />
        </div>
      </div>
      <p v-if="nothing && !problems.length" class="app-layer__note">No calendar account is connected yet.</p>
    </template>
  </section>
</template>

<style scoped src="./layerPart.css"></style>

<style scoped>
/* The Calendars part's own: each calendar's colour dot in a 24px leading slot, and a warning's tone. */
.app-layer__bone--dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
}
.app-layer__lead {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
}
.app-layer__dot {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: rgb(var(--v-theme-primary));
}
.app-layer__status--warning {
  color: rgb(var(--v-theme-warning));
}
</style>
