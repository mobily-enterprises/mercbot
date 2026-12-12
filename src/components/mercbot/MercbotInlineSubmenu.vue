<script setup>
import { computed, ref, useId } from "vue";

// A submenu inside a phone's menu (MercbotAccountMenu.vue's Help and support): a phone has no pointer to hover a submenu
// open beside its row, so its items open in the menu itself, under the row, each tap of the row (or Enter on it) opening
// or closing them. Its slots are a MercbotMenu's, so the menu hands the same row and items to this or to a MercbotMenu:
// the row gets `props` (its click, aria-expanded and id) and `isActive`. A tap on the row stops there, so the menu it is
// in, which closes on a click inside it, stays open. Its items are a group named by the row, in the menu around it,
// whose keys move through them with the menu's other items; the left arrow closes it, back on its row.
const open = ref(false);
const rowId = `mb-inline-${useId()}`;
let row = null;
function toggle(event) {
  event?.stopPropagation();
  row = event?.currentTarget || row;
  open.value = !open.value;
}
function onKeydown(event) {
  if (event.key !== "ArrowLeft") return;
  event.stopPropagation();
  open.value = false;
  row?.focus();
}
const activatorProps = computed(() => ({ onClick: toggle, "aria-expanded": String(open.value), id: rowId }));
</script>

<template>
  <slot name="activator" :props="activatorProps" :is-active="open" />
  <div v-if="open" class="mb-inline-submenu" role="group" :aria-labelledby="rowId" @keydown="onKeydown">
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
