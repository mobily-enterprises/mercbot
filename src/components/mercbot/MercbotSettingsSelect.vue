<script setup>
import { computed, nextTick, ref, useId, watch } from "vue";
import MercbotIconButton from "./MercbotIconButton.vue";

// A settings dropdown: an outlined pill showing the value, opening a list with a tick
// on the current one. Searchable lists (language, timezone) get a field on top. Options are
// { value, label, hint }; the hint shows grey on the right. A search that matches nothing says so, with what was typed.
// By keyboard, as a listbox: the arrows (and Home and End, outside a search field) move through the options, Enter
// (and Space, outside a search field) chooses, Escape closes without choosing, and focus goes back to the button. The
// button is named by its label and described by the value it shows, so a screen reader says both ("Theme, Dark").
const props = defineProps({
  options: { type: Array, required: true },
  label: { type: String, required: true },
  searchable: { type: Boolean, default: false },
  width: { type: Number, default: 240 }
});
const model = defineModel({ type: String, default: "" });
const open = ref(false);
const query = ref("");
const button = ref(null);
const field = ref(null);
const list = ref(null);
// The option the keyboard is at, in what's shown: the list's active option for a screen reader.
const active = ref(0);
const listId = `mb-select-${useId().replace(/[^\w-]/gu, "")}`;
const valueId = `${listId}-value`;

const current = computed(() => props.options.find((option) => option.value === model.value) || props.options[0]);
const shown = computed(() => {
  const text = query.value.trim().toLowerCase();
  if (!text) return props.options;
  return props.options.filter((option) => `${option.label} ${option.hint || ""} ${option.value}`.toLowerCase().includes(text));
});
// What a search that matches nothing says, or "".
const noMatch = computed(() => (shown.value.length ? "" : `Nothing matches “${query.value.trim()}”.`));
const optionId = (index) => `${listId}-${index}`;
const activeId = computed(() => (shown.value[active.value] ? optionId(active.value) : undefined));

// Opening starts at the option chosen now, with the search empty.
watch(open, (value) => {
  if (!value) return;
  query.value = "";
  active.value = Math.max(0, props.options.findIndex((option) => option.value === model.value));
}, { flush: "sync" });

// Searchable lists take typing at once: the field gets focus once the list has opened; other lists, the list itself.
async function focusSearch() {
  await nextTick();
  (field.value || list.value)?.focus();
}

// Typing in the search starts again at the first match.
function searched() {
  active.value = 0;
}

function close() {
  open.value = false;
  button.value?.focus();
}

function choose(option) {
  model.value = option.value;
  close();
}

function onKeydown(event) {
  // Enter and Space on a button inside the search field (its Clear) are the button's own.
  if ((event.key === "Enter" || event.key === " ") && event.target?.tagName === "BUTTON") return;
  const last = shown.value.length - 1;
  const inField = props.searchable;
  if (event.key === "ArrowDown") active.value = Math.min(active.value + 1, last);
  else if (event.key === "ArrowUp") active.value = Math.max(active.value - 1, 0);
  else if (event.key === "Home" && !inField) active.value = 0;
  else if (event.key === "End" && !inField) active.value = last;
  else if (event.key === "Enter" || (event.key === " " && !inField)) {
    if (shown.value[active.value]) choose(shown.value[active.value]);
  } else if (event.key === "Escape") {
    // Only the list closes: Settings, under it, stays open.
    event.stopPropagation();
    close();
  } else return;
  event.preventDefault();
  nextTick(() => list.value?.querySelector(`#${activeId.value}`)?.scrollIntoView({ block: "nearest" }));
}
</script>

<template>
  <v-menu
    v-model="open"
    location="bottom end"
    :offset="4"
    content-class="mb-popover"
    :close-on-content-click="false"
    @after-enter="focusSearch"
  >
    <template #activator="{ props: activator }">
      <button ref="button" v-bind="activator" type="button" class="mb-select" :aria-label="label" :aria-describedby="valueId">
        <span :id="valueId" class="mb-select__value">{{ current?.label }}</span>
        <v-icon icon="$expand" size="14" />
      </button>
    </template>
    <div class="mb-select__menu" :style="{ width: `${width}px` }">
      <div v-if="searchable" class="mb-select__search">
        <v-text-field
          ref="field"
          v-model="query"
          role="combobox"
          aria-autocomplete="list"
          :aria-expanded="open"
          :aria-controls="listId"
          :aria-activedescendant="activeId"
          :aria-label="`Search ${label}`"
          placeholder="Search"
          prepend-inner-icon="$search"
          variant="outlined"
          density="compact"
          hide-details
          @input="searched"
          @keydown="onKeydown"
        >
          <template v-if="query" #append-inner>
            <MercbotIconButton icon="$close" label="Clear the search" tone="bare" size="x-small" @click="query = ''; searched()" />
          </template>
        </v-text-field>
      </div>
      <ul
        :id="listId"
        ref="list"
        class="mb-select__list"
        role="listbox"
        :aria-label="label"
        :tabindex="searchable ? -1 : 0"
        :aria-activedescendant="searchable ? undefined : activeId"
        @keydown="onKeydown"
      >
        <li
          v-for="(option, index) in shown"
          :id="optionId(index)"
          :key="option.value"
          role="option"
          class="mb-select__option"
          :class="{ 'mb-select__option--active': index === active }"
          :aria-selected="option.value === model"
          @click="choose(option)"
          @mousemove="active = index"
        >
          <v-icon icon="$check" size="14" class="mb-select__tick" :style="{ opacity: option.value === model ? 1 : 0 }" />
          <span class="mb-select__label">{{ option.label }}</span>
          <span v-if="option.hint" class="mb-select__hint">{{ option.hint }}</span>
        </li>
      </ul>
      <p v-if="noMatch" class="mb-select__none" role="status">{{ noMatch }}</p>
    </div>
  </v-menu>
</template>

<style scoped>
.mb-select {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 260px;
  height: 30px;
  padding: 0 8px 0 10px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  font: inherit;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
}

.mb-select:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-select__value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-select__menu {
  overflow: hidden;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.mb-select__search {
  padding: 8px;
  border-bottom: 1px solid rgb(var(--v-theme-outline-variant));
}

/* The field draws no ring of its own, so its row takes the focus ring, inside the menu, whose edges would clip one set
   off (docs/ui-style.md, section 10). */

.mb-select__list {
  max-height: 300px;
  margin: 0;
  padding: 4px;
  overflow-y: auto;
  list-style: none;
}

.mb-select__option {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 8px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}

.mb-select__option:hover,
.mb-select__option--active {
  background: rgb(var(--v-theme-surface-container-high));
}

/* The keyboard's focus is on the list (or its search field); the option it's at carries the ring, inside the list. */
.mb-select__list:focus-visible {
  outline: none;
}

.mb-select__list:focus-visible .mb-select__option--active,
.mb-select__search:focus-within + .mb-select__list .mb-select__option--active {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: -2px;
}

.mb-select__tick {
  flex: none;
}

/* A search that matches nothing: one line under the empty list. */
.mb-select__none {
  margin: 0;
  padding: 4px 16px 12px;
  overflow-wrap: anywhere;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-select__label {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The hint gives way first, so an option's own name ("Admin") is never cut while its hint has room to lose. */
.mb-select__hint {
  flex: 0 1000 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
