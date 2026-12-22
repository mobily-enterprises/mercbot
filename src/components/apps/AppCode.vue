<script setup>
import { computed, inject, onBeforeUnmount, ref } from "vue";
import { highlightCode } from "@/components/mercbot/richText.js";
import { APP_SCREEN_KEY } from "./screenKeys.js";

// A `code` part (D-334): a block of code in monospace, coloured as a reply's code is, with its language over it and a
// Copy button that briefly says Copied. It scrolls sideways in its own box, never wrapping a line. `value` is words or
// a formula; `language` only names it.
const props = defineProps({
  node: { type: Object, required: true },
  scope: { type: Object, default: () => ({}) }
});

/** @type {import("../../types.js").ScreenRuntime} */
const runtime = inject(APP_SCREEN_KEY);
const code = computed(() => {
  const result = runtime.evaluate(props.node.value, props.scope);
  return result === undefined || result === null ? "" : String(result);
});
const copied = ref(false);
let resetting = null;

async function copy() {
  try {
    await navigator.clipboard.writeText(code.value);
    copied.value = true;
    clearTimeout(resetting);
    resetting = setTimeout(() => { copied.value = false; }, 1300);
  } catch {
    copied.value = false;
  }
}
onBeforeUnmount(() => clearTimeout(resetting));
</script>

<template>
  <div class="app-code">
    <div class="app-code__bar">
      <span class="app-code__language">{{ node.language || "" }}</span>
      <v-btn size="small" variant="text" prepend-icon="$contentCopy" aria-label="Copy the code" @click="copy">{{ copied ? "Copied" : "Copy" }}</v-btn>
    </div>
    <!-- eslint-disable-next-line vue/no-v-html -- highlightCode escapes every character it doesn't colour -->
    <pre class="mb-code app-code__block"><code v-html="highlightCode(code)" /></pre>
  </div>
</template>

<style scoped>
.app-code {
  width: 100%;
  min-width: 0;
}
/* The language (label-medium, on-surface-variant) at the start, Copy at the end. */
.app-code__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.app-code__language {
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-code__block {
  margin: 4px 0 0;
}
</style>
