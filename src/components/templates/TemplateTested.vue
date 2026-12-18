<script setup>
import { testedBadge, testedMeaning } from "./templatesApi.js";

// A template's tested badge (D-43, D-79): "Tested <date>" while its end-to-end check passed for the template and
// Mercbot as they are now, otherwise nothing. Shown in the gallery, on a template's page and in the preview before Add
// bot.
defineProps({ template: { type: Object, required: true } });
</script>

<template>
  <span v-if="template.tested" class="mb-tested" :title="testedMeaning()" data-tested-badge>
    <v-icon icon="$check" size="14" />{{ testedBadge(template) }}
  </span>
</template>

<style scoped>
/* A passed check's badge is Material 3's success container with its on-container label: success over its own 14%
   tint read 4.08:1 on a gallery card in light and 4.13:1 in dark. */
.mb-tested {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: rgb(var(--v-theme-success-container));
  color: rgb(var(--v-theme-on-success-container));
  font-size: 11px;
  font-weight: 400;
  line-height: 18px;
  white-space: nowrap;
  vertical-align: middle;
}
</style>
