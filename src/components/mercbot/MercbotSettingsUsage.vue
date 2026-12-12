<script setup>
import { onMounted, ref, useId, watch } from "vue";
import AccountSettingsUsageSection from "@/components/account/settings/AccountSettingsUsageSection.vue";
import { accountApi } from "./accountApi.js";
import { homeChanges } from "./homesApi.js";
import MercbotInternetToday from "./MercbotInternetToday.vue";
import MercbotSpendingReport from "./MercbotSpendingReport.vue";

// Settings → Spending (D-73): this month, then a report of any period by day, kind, bot and person (the whole home for
// its owners and admins, a member's own use otherwise) with its CSV, the home's commands' internet today (D-127), and
// how spending is counted. Each part is a section named by its heading, as a screen reader lists them.
const emit = defineEmits(["failure", "notify"]);
const summary = ref(null);
const monthId = useId();
const countedId = useId();

// The read failed: said in place, with Try again.
const failed = ref(false);
async function load() {
  failed.value = false;
  try {
    summary.value = await accountApi.usage();
  } catch (error) {
    failed.value = !summary.value;
    emit("failure", error);
  }
}

onMounted(load);
watch(homeChanges, load);
</script>

<template>
  <div>
    <section :aria-labelledby="monthId">
      <h3 :id="monthId" class="mb-set-group">This month</h3>
      <AccountSettingsUsageSection v-if="summary" :summary="summary" class="mb-usage-block" />
      <v-alert v-else-if="failed" type="error" variant="tonal" density="compact" class="mb-usage-block">
        This month's use couldn't be read.
        <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
      </v-alert>
      <div v-else class="mb-set-card mb-usage-block" role="status" aria-busy="true" aria-label="Loading this month's use">
        <v-skeleton-loader type="heading, text" class="mb-spend__loading" />
      </div>
    </section>

    <MercbotSpendingReport class="mb-usage-block" @failure="emit('failure', $event)" />

    <MercbotInternetToday @failure="emit('failure', $event)" />

    <section :aria-labelledby="countedId">
      <h3 :id="countedId" class="mb-set-group">How spending is counted</h3>
      <div class="mb-set-card mb-usage-block">
        <p class="mb-set-row mb-spend__hint">
          Spending is what your own keys' work costs at the AI providers, as each provider reports it; a use whose cost its
          provider didn't report is shown as unknown, never as $0.
          The time chats' computers are awake and bots' commands run is counted as use, with no cost. Days and months are UTC's.
        </p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.mb-usage-block {
  margin-bottom: 26px;
}

.mb-spend__loading {
  background: transparent;
}

.mb-spend__hint {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
