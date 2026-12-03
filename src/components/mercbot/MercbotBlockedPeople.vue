<script setup>
import { onMounted, ref } from "vue";
import { chatsApi } from "./chatsApi.js";
import { useBlocks } from "./useBlocks.js";

// Settings → General's Blocked people (D-227): everyone the person blocked in this home, by name, each with Unblock.
// Read when the section opens; unblocking keeps the shared list (useBlocks.js) as the server answers it.
const emit = defineEmits(["failure", "notify"]);
const blocks = useBlocks();
const people = ref(null);

onMounted(async () => {
  try {
    people.value = (await chatsApi.blocked()).people;
  } catch (error) {
    people.value = [];
    emit("failure", error);
  }
});

async function unblock(person) {
  try {
    await blocks.unblock(person.id);
    people.value = people.value.filter((each) => each.id !== person.id);
    emit("notify", `${person.name} is unblocked`);
  } catch (error) {
    emit("failure", error);
  }
}
</script>

<template>
  <p class="mb-set-group">Blocked people</p>
  <div class="mb-set-card" aria-live="polite">
    <div v-if="people === null" class="mb-set-row" aria-busy="true">
      <span class="mb-set-row__text"><span class="mb-set-row__description">Loading…</span></span>
    </div>
    <div v-else-if="!people.length" class="mb-set-row">
      <span class="mb-set-row__text">
        <span class="mb-set-row__description">You haven't blocked anyone. Block someone from their card: their messages are hidden from you and they can't message you directly.</span>
      </span>
    </div>
    <div v-for="person in people || []" :key="person.id" class="mb-set-row">
      <span class="mb-set-row__text"><span class="mb-set-row__label">{{ person.name }}</span></span>
      <v-btn variant="text" size="small" :aria-label="`Unblock ${person.name}`" @click="unblock(person)">Unblock</v-btn>
    </div>
  </div>
</template>
