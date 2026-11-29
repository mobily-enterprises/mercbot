<script setup>
// An empty list or table (D-167, Material 3's empty state): an icon and one short line saying what would be there, in
// on-surface-variant (docs/ui-style.md, section 9). Its words are the part's own `empty`, else "Nothing here yet.".
defineProps({
  text: { type: String, required: true },
  icon: { type: String, default: "$inbox" }
});
</script>

<template>
  <div class="app-empty" role="status">
    <v-icon :icon="icon" size="32" color="on-surface-variant" aria-hidden="true" />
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
</style>
