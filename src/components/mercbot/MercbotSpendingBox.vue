<script setup>
// The account menu's Spending box (D-73): the month and its figure, whose spending it is (or the note a copy built on
// Mercbot gives, in error when it needs attention), then its items, each leading to Settings → Spending. On a computer
// it opens beside the menu's Spending row; on a phone it sits in the menu under the row, its items 48px tall
// (MercbotAccountMenu.vue). Choosing an item sends `see` with its words, and the menu opens the section that item leads to.
// It is a group named Spending, as its row is, so a screen reader finds the box by that name; beside the menu on a computer
// it is the menu its row opens, and the account menu binds it as one (MercbotMenu). Its items are menu items either way.
defineProps({
  // { figure, month, note, attention, items }, as the menu words them.
  spending: { type: Object, required: true },
  phone: { type: Boolean, default: false }
});
const emit = defineEmits(["see"]);
</script>

<template>
  <div class="mb-spending" :class="{ 'mb-spending--phone': phone }" role="group" aria-label="Spending">
    <div class="mb-spending__line">
      <span class="mb-spending__name">{{ spending.month }}</span>
      <span class="mb-spending__figure">{{ spending.figure }}</span>
    </div>
    <p class="mb-spending__note" :class="{ 'mb-spending__note--attention': spending.attention }">{{ spending.note }}</p>
    <v-divider class="my-1" />
    <v-list density="compact" class="py-0 bg-transparent" role="none">
      <v-list-item v-for="item in spending.items" :key="item" :min-height="phone ? 48 : 32" class="px-3" role="menuitem" @click="emit('see', item)">
        <span class="mb-spending__item">{{ item }}</span>
      </v-list-item>
    </v-list>
  </div>
</template>

<style scoped>
.mb-spending {
  width: 226px;
  padding: 8px 0 4px;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

/* In the phone's menu, under its Spending row: as wide as the menu, set in from its edges. */
.mb-spending--phone {
  width: auto;
  margin: 0 8px 4px;
  background: rgb(var(--v-theme-surface-container));
}

.mb-spending__line {
  display: flex;
  gap: 8px;
  justify-content: space-between;
  padding: 0 12px;
  font-size: 13px;
}

.mb-spending__figure {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-spending__note {
  margin: 2px 0 6px;
  padding: 0 12px;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-spending__note--attention {
  color: rgb(var(--v-theme-error));
}

.mb-spending__item {
  font-size: 13px;
  white-space: nowrap;
}

.mb-spending--phone .mb-spending__line,
.mb-spending--phone .mb-spending__item {
  font-size: 14px;
}

.mb-spending--phone .mb-spending__note {
  font-size: 13px;
}
</style>
