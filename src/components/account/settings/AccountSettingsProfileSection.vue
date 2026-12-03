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
</script>

<template>
  <v-sheet rounded="lg" color="surface-container-low">
    <div class="pa-4">
      <v-form @submit.prevent="profile.submit" novalidate>
        <v-row class="mb-2">
          <v-col cols="12" md="4" class="d-flex flex-column align-center justify-center">
            <v-avatar :size="profile.avatar.size" color="surface-variant" rounded="circle" class="mb-3">
              <v-img v-if="profile.avatar.effectiveUrl" :src="profile.avatar.effectiveUrl" :alt="avatarWords" cover />
              <span v-else>{{ profile.initials.value }}</span>
            </v-avatar>
            <div class="text-on-surface-variant">Preview size: {{ profile.avatar.size }} px</div>
          </v-col>

          <v-col cols="12" md="8">
            <div class="d-flex flex-wrap align-center ga-2 mb-2">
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

            <div v-if="profile.selectedAvatarFileName.value" class="text-on-surface-variant mb-2">
              Selected file: {{ profile.selectedAvatarFileName.value }}
            </div>
          </v-col>
        </v-row>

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
    </div>
  </v-sheet>
</template>
