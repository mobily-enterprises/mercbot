<script setup>
import { spentWords } from "@/components/mercbot/accountApi.js";
import { monthLabel } from "@/components/mercbot/spendingView.js";

// Spending (D-73, D-76): what this month (UTC) cost so far, the whole home's for its owners and admins and a member's
// own use otherwise. Settings → Spending reads the figures, says when they're loading or couldn't be read, and hands
// them in (MercbotSettingsUsage.vue).
defineProps({ summary: { type: Object, required: true } });
</script>

<template>
  <section class="mb-usage">
    <div class="mb-usage__cards">
      <div class="mb-usage__card">
        <p class="mb-usage__label">{{ summary.scope === "home" ? "This home" : "Your use" }} in {{ monthLabel(summary.month, { year: false }) }}</p>
        <p class="mb-usage__figure" data-testid="month-spending">{{ spentWords(summary.monthNano, summary.unknownCalls) }}</p>
        <p class="mb-usage__reset">
          {{ summary.scope === "home" ? "Every bot's replies, pictures, computer time and commands." : "Your bots' work for you; the home's owners and admins see the whole home." }}
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mb-usage {
  max-width: 636px;
}

.mb-usage__cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.mb-usage__card {
  padding: 16px 18px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.mb-usage__label,
.mb-usage__reset {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-usage__figure {
  margin: 6px 0 6px;
  font-size: 22px;
  font-weight: 600;
  line-height: 30px;
}
</style>
