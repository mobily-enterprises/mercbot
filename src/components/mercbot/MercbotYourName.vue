<script setup>
import { PERSON_NAME_MAX } from "./yourName.js";

// The person's own name, asked where they haven't given one yet (yourName.js: what JSKIT made from their email isn't
// one): their bots call them by it, and a home's welcome greets them by it (D-304). The screen holding it checks and saves
// it; `problem` is what it refused, said in place.
const name = defineModel({ type: String, default: "" });
defineProps({
  id: { type: String, required: true },
  problem: { type: String, default: "" },
  readonly: { type: Boolean, default: false }
});
</script>

<template>
  <v-text-field
    :id="id"
    v-model="name"
    label="Your name"
    :maxlength="PERSON_NAME_MAX"
    :readonly="readonly"
    :error-messages="problem"
    hint="What your bots call you. You can change it any time in Your account."
    persistent-hint
    autocomplete="name"
    variant="outlined" density="comfortable"
  />
</template>
