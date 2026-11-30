<script setup>
// An empty list or table (D-167, Material 3's empty state): its icon at 40px, centred on a 72px circle in
// primary-container, and one short line saying what would be there, in on-surface-variant (docs/ui-style.md, section 9).
// Its words are the part's own `empty`, else "Nothing here yet.".
defineProps({
  text: { type: String, required: true },
  icon: { type: String, default: "$inbox" }
});
</script>

<template>
  <div class="app-empty" role="status">
    <span class="app-empty__circle">
      <v-icon :icon="icon" size="40" color="on-primary-container" aria-hidden="true" />
    </span>
    <span class="mb-text-13 text-on-surface-variant">{{ text }}</span>
  </div>
</template>

<style scoped>
.app-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px 16px;
  text-align: center;
}
.app-empty__circle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: rgb(var(--v-theme-primary-container));
}
</style>
