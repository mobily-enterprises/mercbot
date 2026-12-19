<script setup>
import { computed } from "vue";
import MercbotPill from "@/components/mercbot/MercbotPill.vue";

// Settings → Profile (JSKIT's account settings): the picture and the name. JSKIT heads the section (its title beside the
// list, the app bar's alone), so it has no title of its own; Save is the form's dark pill and Replace avatar the neutral
// one (docs/ui-style.md, section 6).

const props = defineProps({
  runtime: {
    type: Object,
    required: true
  }
});

const profile = props.runtime.profile;
const busy = computed(() => profile.isSaving.value || profile.isDeletingAvatar.value || profile.isRefreshing.value);
// The picture's words for a screen reader: no name sits beside it.
const avatarWords = computed(() => {
  const name = String(profile.form.displayName || "").trim();
  return name ? `${name}'s avatar` : "Your avatar";
});

// The form saves in place: its submit's default, which VForm otherwise carries out once the fields are valid (the
// browser posting the page), is prevented here. A .prevent modifier does the same in the browser, but Vue's
// server-side compile, which the client tests render the section with, drops the modifiers of a component's listener
// in the section's own template, so the tests couldn't see it.
function save(event) {
  event.preventDefault();
  profile.submit(event);
}
</script>

<template>
  <v-form novalidate @submit="save">
    <div class="d-flex flex-wrap align-center ga-4 mb-4">
      <v-avatar :size="profile.avatar.size" color="surface-variant" rounded="circle">
        <v-img v-if="profile.avatar.effectiveUrl" :src="profile.avatar.effectiveUrl" :alt="avatarWords" cover />
        <span v-else>{{ profile.initials.value }}</span>
      </v-avatar>
      <div class="d-flex flex-wrap align-center ga-2">
        <MercbotPill :disabled="busy" @click="profile.openAvatarEditor">Replace avatar</MercbotPill>
        <v-btn
          v-if="profile.avatar.hasUploadedAvatar"
          variant="text"
          color="error"
          :disabled="busy"
          @click="profile.removeAvatar"
        >
          {{ profile.isDeletingAvatar.value ? "Removing avatar…" : "Remove avatar" }}
        </v-btn>
      </div>
      <div v-if="profile.selectedAvatarFileName.value" class="text-on-surface-variant">
        Selected file: {{ profile.selectedAvatarFileName.value }}
      </div>
    </div>

    <v-row>
      <v-col cols="12" md="6">
        <v-text-field
          v-model="profile.form.displayName"
          label="Display name"
          variant="outlined"
          density="comfortable"
          autocomplete="nickname"
          :readonly="profile.isSaving.value || profile.isRefreshing.value"
          :error-messages="profile.fieldErrors.displayName"
        />
      </v-col>

      <v-col cols="12" md="6">
        <v-text-field
          v-model="profile.form.email"
          label="Email"
          variant="outlined"
          density="comfortable"
          readonly
          hint="Can't be changed here"
          persistent-hint
        />
      </v-col>
    </v-row>

    <MercbotPill type="submit" tone="dark" :disabled="busy">
      {{ profile.isSaving.value ? "Saving profile…" : "Save profile" }}
    </MercbotPill>
  </v-form>
</template>
