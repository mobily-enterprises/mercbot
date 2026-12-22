<script setup>
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import { initialsOf } from "./messageAuthors.js";

// The pocket's People (amazing mode, D-322; plan item 16, design C-PPL-01): everyone in the home, each with their role,
// on the shared frame, so a card in the chat. A person's Card opens their card (`card`, as a figure's does), Message
// their quiet corner with the person (`message`); the person themselves has neither.
defineProps({
  open: { type: Boolean, required: true },
  people: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" }
});
const emit = defineEmits(["close", "card", "message"]);
</script>

<template>
  <MercbotDialogFrame :open="open" :title="`People in ${homeName}`" :frame="{ class: 'mb-people-card' }" @close="emit('close')">
    <p v-if="!people.length" class="mb-people-card__none">Only you, so far.</p>
    <ul v-else class="mb-people-card__list">
      <li v-for="person in people" :key="person.id" class="mb-people-card__person">
        <span class="mb-people-card__initials" aria-hidden="true">{{ initialsOf(person.name) }}</span>
        <span class="mb-people-card__text">
          <span class="mb-people-card__name">{{ person.id === me ? `${person.name} (you)` : person.name }}</span>
          <span class="mb-people-card__role">{{ person.roleLabel }}</span>
        </span>
        <template v-if="person.id !== me">
          <v-btn variant="text" :aria-label="`${person.name}'s card`" @click="emit('card', person.id)">Card</v-btn>
          <v-btn variant="text" :aria-label="`Message ${person.name}`" @click="emit('message', person.id)">Message</v-btn>
        </template>
      </li>
    </ul>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-people-card__none {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-people-card__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-people-card__person {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
}

.mb-people-card__initials {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
  font-weight: 600;
}

.mb-people-card__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.mb-people-card__name {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-people-card__role {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}
</style>
