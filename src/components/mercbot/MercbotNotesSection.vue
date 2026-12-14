<script setup>
import { computed } from "vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotMenu from "./MercbotMenu.vue";
import { learnedLine, useBotNotes } from "./useBotNotes.js";

// A bot's notes (D-305), on its card's Details under its Knowledge: what it noted while it worked, in the chats the
// person can open, newest first, each with the chat it was learned in under it. Its maker and the home's owners and
// admins remove one from its menu (D-302), after a question; nobody adds one here: the bot notes them itself.
const props = defineProps({
  bot: { type: Object, required: true },
  tab: { type: String, required: true }
});
const emit = defineEmits(["failure"]);

const { noted, problem, notes, canRemove, removing, load, confirmRemove } = useBotNotes({
  bot: () => props.bot,
  tab: computed(() => props.tab),
  onFailure: (error) => emit("failure", error)
});
const removeOpen = computed({ get: () => Boolean(removing.value), set: (value) => { if (!value) removing.value = null; } });
</script>

<template>
  <section class="mb-notes" aria-labelledby="mb-notes-title">
    <p id="mb-notes-title" class="mb-notes__label">{{ bot.name }}'s notes</p>
    <v-alert v-if="!noted && problem" type="error" variant="tonal" density="compact">
      {{ problem }}
      <template #append><v-btn variant="text" size="small" @click="load">Try again</v-btn></template>
    </v-alert>
    <v-skeleton-loader v-else-if="!noted" type="list-item-two-line" class="mb-notes__skeleton" aria-busy="true" :aria-label="`Loading ${bot.name}'s notes`" />
    <p v-else-if="!notes.length" class="mb-notes__empty">{{ bot.name }} hasn't noted anything yet. It notes what it learns while it works.</p>
    <ul v-else class="mb-notes__list" :aria-label="`${bot.name}'s notes`">
      <li v-for="note in notes" :key="note.id" class="mb-notes__note" :data-note="note.id">
        <span class="mb-notes__text">
          <span class="mb-notes__words">{{ note.text }}</span>
          <span class="mb-notes__where">{{ learnedLine(note) }}</span>
        </span>
        <MercbotMenu v-if="canRemove" location="bottom end" :offset="4">
          <template #activator="{ props: menuProps }">
            <MercbotIconButton v-bind="menuProps" icon="$moreHoriz" label="More for this note" tone="bare" size="x-small" :icon-size="16" />
          </template>
          <template #default="{ menu }">
            <v-list v-bind="menu" density="compact" class="py-1" width="160">
              <v-list-item min-height="32" class="px-3" role="menuitem" @click="removing = note">
                <span class="mb-notes__menu text-error"><v-icon icon="$delete" size="16" />Remove</span>
              </v-list-item>
            </v-list>
          </template>
        </MercbotMenu>
      </li>
    </ul>

    <MercbotConfirmDialog
      v-model="removeOpen"
      title="Remove this note?"
      :text="`${bot.name} will no longer read it in any chat.`"
      confirm-label="Remove"
      @confirm="confirmRemove"
    />
  </section>
</template>

<style scoped src="./MercbotNotesSection.css"></style>
