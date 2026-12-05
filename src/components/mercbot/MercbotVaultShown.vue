<script setup>
import { computed, onBeforeUnmount, ref } from "vue";

// A Vault item's values as Show reveals them (D-263, vaultReveal.js), each with its own Copy: a login's password and
// notes, a secret's value and notes, a card's number, expiry, name, security code and billing address.
const props = defineProps({
  item: { type: Object, required: true },
  values: { type: Object, required: true }
});

/** A card's number in groups of four, as it's printed. */
const grouped = (digits) => String(digits || "").replace(/(\d{4})(?=\d)/gu, "$1 ");

const rows = computed(() => {
  const data = props.item.data || {};
  const all = {
    login: [["Password", props.values.password], ["Notes", props.values.notes]],
    secret: [["Value", props.values.value], ["Notes", props.values.notes]],
    card: [
      ["Card number", grouped(props.values.number), props.values.number],
      ["Expiry", data.expiry],
      ["Name on card", data.name],
      ["Security code", props.values.code],
      ["Billing address", props.values.billing]
    ]
  }[props.item.kind] || [];
  return all.filter(([, shown]) => String(shown || "").trim()).map(([name, shown, copied]) => ({ name, shown, copied: copied ?? shown }));
});

// The row just copied says so for a moment.
const copied = ref("");
let timer = null;
async function copy(row) {
  try {
    await navigator.clipboard.writeText(row.copied);
    copied.value = row.name;
  } catch {
    copied.value = "";
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    copied.value = "";
  }, 2000);
}
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <dl class="mb-shown">
    <div v-for="row in rows" :key="row.name" class="mb-shown__row">
      <dt class="mb-shown__name">{{ row.name }}</dt>
      <dd class="mb-shown__value">{{ row.shown }}</dd>
      <dd class="mb-shown__copy">
        <button type="button" class="mb-shown__button" :aria-label="`Copy ${row.name.toLowerCase()}`" @click="copy(row)">
          <v-icon :icon="copied === row.name ? '$check' : '$contentCopy'" size="14" />
          <span>{{ copied === row.name ? "Copied" : "Copy" }}</span>
        </button>
      </dd>
    </div>
  </dl>
</template>

<style scoped>
.mb-shown {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 8px 0 0;
}

.mb-shown__row {
  display: grid;
  grid-template-columns: minmax(96px, auto) 1fr auto;
  align-items: start;
  gap: 8px;
  font-size: 13px;
}

.mb-shown__name {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-shown__value {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  user-select: all;
}

.mb-shown__copy {
  margin: 0;
}

.mb-shown__button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 0;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-high));
  font: inherit;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-shown__button:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

@media (max-width: 599px) {
  .mb-shown__row {
    grid-template-columns: 1fr auto;
  }

  .mb-shown__name {
    grid-column: 1 / -1;
  }
}
</style>
