<script setup>
import { computed, onMounted, ref, useId, watch } from "vue";
import { formatSize, internetApi } from "./filesApi.js";
import { homeChanges } from "./homesApi.js";
import { currentLanguage, currentTimeZone } from "./shellPreferences.js";

// Settings → Spending: what the home's bot commands used of the internet today (a UTC day, its restart said in the
// person's time zone), of the most they may in a day, and each command's and each bot's own limits (D-127). The day's
// budget is the whole home's, so everyone sees it.
const emit = defineEmits(["failure"]);
// The section is named by its heading, "Internet today".
const titleId = useId();
const today = ref(null);
const used = computed(() => (today.value ? today.value.received + today.value.sent : 0));
const share = computed(() => (today.value ? Math.min(100, Math.round((used.value / today.value.homeDay) * 100)) : 0));
const spent = computed(() => Boolean(today.value) && used.value >= today.value.homeDay);

// When the day starts again (midnight UTC, from the server), as the time it is where the person is, "tomorrow" when
// that's another day there: "at 8:00 am", "tomorrow at 8:00 am"; "at midnight" where it is midnight there (UTC's own
// zone, London in winter), never "tomorrow at 0:00".
const startsAgain = computed(() => {
  if (!today.value) return "";
  const at = new Date(today.value.startsAgainAt);
  const timeZone = currentTimeZone();
  const dayIn = (moment) => moment.toLocaleDateString("en-CA", { timeZone });
  if (dayIn(at) !== dayIn(new Date(at.getTime() - 60_000))) return "at midnight";
  const time = at.toLocaleTimeString(currentLanguage(), { timeZone, hour: "numeric", minute: "2-digit" });
  return `${dayIn(at) === dayIn(new Date()) ? "" : "tomorrow "}at ${time}`;
});

// The read failed: said in place, with Try again.
const failed = ref(false);
async function load() {
  failed.value = false;
  try {
    today.value = await internetApi.today();
  } catch (error) {
    failed.value = !today.value;
    emit("failure", error);
  }
}

onMounted(load);
watch(homeChanges, load);
</script>

<template>
  <section :aria-labelledby="titleId">
    <h3 :id="titleId" class="mb-set-group">Internet today</h3>
    <p class="mb-internet__lead">What your bots' commands on their computers downloaded and uploaded today, of the most this home's may in a day.</p>
    <v-alert v-if="!today && failed" type="error" variant="tonal" density="compact">
      Today's internet use couldn't be read.
      <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
    </v-alert>
    <div v-else-if="!today" class="mb-set-card mb-internet__loading" role="status" aria-busy="true" aria-label="Loading today's internet use">
      <v-skeleton-loader type="heading, text" class="mb-internet__skeleton" />
    </div>
    <div v-else class="mb-set-card mb-internet">
      <div class="mb-internet__body">
        <p class="mb-internet__label">Used today</p>
        <p class="mb-internet__figure" data-testid="internet-today">{{ formatSize(used) }} of {{ formatSize(today.homeDay) }}</p>
        <v-progress-linear
          :model-value="share"
          :color="spent ? 'error' : 'primary'"
          bg-color="surface-container-highest"
          height="6"
          rounded
          :aria-label="`${formatSize(used)} of ${formatSize(today.homeDay)} of internet used today`"
        />
        <p class="mb-internet__note" data-testid="internet-ways">
          Received {{ formatSize(today.received) }}, sent {{ formatSize(today.sent) }}.
          {{ spent ? "Used up: commands reach the internet again" : "It starts again" }} {{ startsAgain }}.
        </p>
      </div>
      <p class="mb-internet__hint">
        Each command may receive {{ formatSize(today.commandIn) }} and send {{ formatSize(today.commandOut) }}, and each
        bot may open {{ today.perMinute }} new connections a minute. A bot whose command goes past one is told why in its
        output.
      </p>
    </div>
  </section>
</template>

<style scoped>
.mb-internet__lead {
  margin: -4px 0 10px;
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 13px;
}

.mb-internet__loading {
  margin-bottom: 26px;
}

.mb-internet__skeleton {
  background: transparent;
}

.mb-internet__body {
  padding: 16px 18px 12px;
}

.mb-internet__label,
.mb-internet__note,
.mb-internet__hint {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-internet__figure {
  margin: 6px 0 10px;
  font-size: 22px;
  font-weight: 600;
  line-height: 30px;
}

.mb-internet__note {
  margin-top: 10px;
}

.mb-internet__hint {
  padding: 12px 18px;
  border-top: 1px solid rgb(var(--v-theme-outline-variant));
  font-size: 12px;
}
</style>
