<script setup>
import { computed, useId } from "vue";
import { ratingStars, ratingWords } from "@local/apps/shared";

// A rating field (D-334) as stars. To read (`readonly`, a record's page): its stars filled then empty, one image a screen
// reader names "4 of 5 stars". To tap (a form): Vuetify's rating under the field's label, as many stars as the field has
// (its max, 5 when it has none), each a button a screen reader names "Rating 3 of 5"; tapping the star it holds clears
// it, so empty is no rating. Filled stars take the primary role and empty ones on-surface-variant, as Material 3 colours
// a chosen and an unchosen control; its helper text, or what's wrong, sits under it as a text field's does.
const props = defineProps({
  field: { type: Object, required: true },
  modelValue: { type: [Number, String], default: null },
  label: { type: String, default: "" },
  readonly: { type: Boolean, default: false },
  hint: { type: String, default: "" },
  errorMessages: { type: [String, Array], default: "" }
});
const emit = defineEmits(["update:modelValue"]);

const stars = computed(() => ratingStars(props.field));
const filled = computed(() => Math.min(stars.value, Math.round(Number(props.modelValue) || 0)));
const problem = computed(() => [props.errorMessages].flat().filter(Boolean)[0] || "");
const labelId = useId();
/** A tap as the field keeps it: a number of stars, or nothing once its star is tapped again (Vuetify's 0). */
const rated = (value) => emit("update:modelValue", Number(value) || null);
</script>

<template>
  <span v-if="readonly" class="app-rating app-rating--read" role="img" :aria-label="ratingWords(field, modelValue)">
    <v-icon
      v-for="star in stars"
      :key="star"
      :icon="star <= filled ? '$ratingFull' : '$ratingEmpty'"
      :color="star <= filled ? 'primary' : 'on-surface-variant'"
      size="20"
      aria-hidden="true"
    />
  </span>
  <div v-else class="app-rating" role="group" :aria-labelledby="labelId">
    <div :id="labelId" class="app-rating__label">{{ label }}</div>
    <v-rating
      :model-value="filled"
      :length="stars"
      clearable
      hover
      color="on-surface-variant"
      active-color="primary"
      @update:model-value="rated"
    />
    <div v-if="problem || hint" class="app-rating__message" :class="{ 'app-rating__message--problem': problem }" :role="problem ? 'alert' : undefined">
      {{ problem || hint }}
    </div>
  </div>
</template>

<style scoped>
/* To read: the stars in a row on the value's line, 2px apart. */
.app-rating--read {
  display: inline-flex;
  gap: 2px;
  vertical-align: middle;
}
/* To tap: the label as a field's (body-small, on-surface-variant), the stars on the form's keyline under it, and 8px
   below before the next field. */
.app-rating:not(.app-rating--read) {
  margin-bottom: 8px;
}
.app-rating__label {
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-rating__message {
  padding-top: 4px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-rating__message--problem {
  color: rgb(var(--v-theme-error));
}
</style>
