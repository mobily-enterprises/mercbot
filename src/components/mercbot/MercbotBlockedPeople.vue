<script setup>
import { onMounted, ref } from "vue";
import { chatsApi } from "./chatsApi.js";
import { useBlocks } from "./useBlocks.js";

// Settings → General's Blocked people (D-227): everyone the person blocked in this home, by name, each with Unblock.
// Read when the section opens, and shown once read, only in a home with someone else in it or someone blocked: a home of
// one person, as any copy of Mercbot on its own has, has no one to block. Unblocking keeps the shared list
// (useBlocks.js) as the server answers it.
const emit = defineEmits(["failure", "notify"]);
const blocks = useBlocks();
const people = ref(null);
const others = ref(false);

async function load() {
  try {
    const answer = await chatsApi.blocked();
    people.value = answer.people;
    others.value = answer.others;
  } catch (error) {
    people.value = [];
    emit("failure", error);
  }
}
onMounted(load);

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
  <template v-if="people && (others || people.length)">
    <p class="mb-set-group">Blocked people</p>
    <div class="mb-set-card" aria-live="polite">
      <div v-if="!people.length" class="mb-set-row">
        <span class="mb-set-row__text">
          <span class="mb-set-row__description">You haven't blocked anyone. Block someone from their card: their messages are hidden from you and they can't message you directly.</span>
        </span>
      </div>
      <div v-for="person in people" :key="person.id" class="mb-set-row">
        <span class="mb-set-row__text"><span class="mb-set-row__label">{{ person.name }}</span></span>
        <v-btn variant="text" size="small" :aria-label="`Unblock ${person.name}`" @click="unblock(person)">Unblock</v-btn>
      </div>
    </div>
  </template>
</template>
