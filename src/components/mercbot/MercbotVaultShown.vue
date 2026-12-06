<script setup>
import { computed, onBeforeUnmount, ref } from "vue";
import MercbotPill from "./MercbotPill.vue";

// A Vault item's values as Show reveals them (D-263, vaultReveal.js), each with its own Copy: a login's password and
// notes, a secret's value and notes, a card's number, expiry, name, security code and billing address. A copy the browser
// won't make says so, pointing at the value, which selects whole with one click. A screen reader hears which one was
// copied from a status the page keeps (its Copy keeps its name, so the change on the button alone isn't said).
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

// The row just copied says so for a moment; a copy that failed says what to do instead.
const copied = ref("");
const copyProblem = ref("");
let timer = null;
async function copy(row) {
  try {
    await navigator.clipboard.writeText(row.copied);
    copied.value = row.name;
    copyProblem.value = "";
  } catch {
    copied.value = "";
    copyProblem.value = `Couldn't copy. Select the ${row.name.toLowerCase()} to copy it.`;
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    copied.value = "";
  }, 2000);
}
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div data-vault-shown>
    <dl class="mb-shown">
      <div v-for="row in rows" :key="row.name" class="mb-shown__row">
        <dt class="mb-shown__name">{{ row.name }}</dt>
        <dd class="mb-shown__value">{{ row.shown }}</dd>
        <dd class="mb-shown__copy">
          <MercbotPill :aria-label="`Copy ${row.name.toLowerCase()}`" @click="copy(row)">
            <v-icon :icon="copied === row.name ? '$check' : '$contentCopy'" size="16" />
            {{ copied === row.name ? "Copied" : "Copy" }}
          </MercbotPill>
        </dd>
      </div>
    </dl>
    <p class="d-sr-only" role="status">{{ copied ? `${copied} copied` : "" }}</p>
    <p v-if="copyProblem" class="mb-shown__problem" role="alert">{{ copyProblem }}</p>
  </div>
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
  align-items: center;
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

.mb-shown__problem {
  margin: 6px 0 0;
  font-size: 12px;
  color: rgb(var(--v-theme-error));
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
