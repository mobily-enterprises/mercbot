<script setup>
import { computed, ref } from "vue";

// A submenu inside a phone's menu (MercbotAccountMenu.vue's Help and support): a phone has no pointer to hover a submenu
// open beside its row, so its items open in the menu itself, under the row, each tap of the row (or Enter on it) opening
// or closing them. Its slots are a v-menu's, so the menu hands the same row and items to this or to a v-menu: the row
// gets `props` (its click and aria-expanded) and `isActive`. A tap on the row stops there, so the menu it is in, which
// closes on a click inside it, stays open. The keys are a submenu's: the up and down arrows move among its items only (the
// menu's own list, around it, would move too), and the left arrow closes it, back on its row.
const open = ref(false);
let row = null;
function toggle(event) {
  event?.stopPropagation();
  row = event?.currentTarget || row;
  open.value = !open.value;
}
const ITEM_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
function onKeydown(event) {
  if (ITEM_KEYS.has(event.key)) event.stopPropagation();
  if (event.key !== "ArrowLeft") return;
  event.stopPropagation();
  open.value = false;
  row?.focus();
}
const activatorProps = computed(() => ({ onClick: toggle, "aria-expanded": String(open.value) }));
</script>

<template>
  <slot name="activator" :props="activatorProps" :is-active="open" />
  <div v-if="open" class="mb-inline-submenu" @keydown="onKeydown">
    <slot />
  </div>
</template>

<style scoped>
/* Set in under their row, on the menu's own surface. */
.mb-inline-submenu {
  padding-left: 16px;
}

.mb-inline-submenu :deep(.v-list) {
  padding: 0;
  background: transparent;
}

/* Every item a 48px touch target, whatever height its own author gave it for a computer's pointer. */
.mb-inline-submenu :deep(.v-list-item) {
  min-height: 48px !important;
}
</style>
