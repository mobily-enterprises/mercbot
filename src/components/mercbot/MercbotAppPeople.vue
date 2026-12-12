<script setup>
import { onMounted, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { pluginsApi } from "./pluginsApi.js";
import { saidByServer } from "./accountApi.js";
import MercbotPill from "./MercbotPill.vue";

// Who each of the home's people is at an app connected with the home's API credentials (D-93): the person's own (by
// their email address, or the user they pick, which an owner or admin confirms), and for owners and admins everyone's,
// with the picks waiting for them.
const props = defineProps({
  plugin: { type: Object, required: true },
  account: { type: Object, required: true },
  managesHome: { type: Boolean, default: false }
});
const me = ref(null);
const people = ref([]);
// How many of the home's people past those listed the app hasn't checked yet.
const more = ref(0);
const words = ref("");
const found = ref(null);
const busy = ref(false);
const problem = ref("");
// Why who the person is couldn't be read, said with Try again in place of the line that never came.
const loadProblem = ref("");

async function load() {
  problem.value = "";
  loadProblem.value = "";
  try {
    me.value = await pluginsApi.appPerson(props.account.id);
    if (props.managesHome) {
      const listed = await pluginsApi.appPeople(props.account.id);
      people.value = listed.people;
      more.value = Number(listed.more) || 0;
    }
  } catch (error) {
    const said = saidByServer(error, `Couldn't read who you are in ${props.plugin.name}.`);
    if (me.value) problem.value = said;
    else loadProblem.value = said;
  }
}
onMounted(load);
watch(() => props.account.label, load);

async function search() {
  if (words.value.trim().length < 2 || busy.value) return;
  busy.value = true;
  problem.value = "";
  try {
    found.value = (await pluginsApi.appUsers(props.account.id, words.value.trim())).users;
  } catch (error) {
    problem.value = saidByServer(error, "That search didn't work.");
  } finally {
    busy.value = false;
  }
}

async function act(work) {
  if (busy.value) return;
  busy.value = true;
  problem.value = "";
  try {
    await work();
    found.value = null;
    words.value = "";
    await load();
  } catch (error) {
    problem.value = saidByServer(error, "That didn't work. Try again.");
  } finally {
    busy.value = false;
  }
}

const pick = (user) => act(() => pluginsApi.pickAppUser(props.account.id, user.id));
const confirm = (person) => act(() => pluginsApi.confirmAppPerson(props.account.id, person.id));
const forget = (userId) => act(() => pluginsApi.forgetAppPerson(props.account.id, userId));

/** How a person's row reads. */
function state(person) {
  if (person.via === "email") return `${person.appUser.name}, by email address`;
  if (person.via === "picked") return `${person.appUser.name}, picked and confirmed`;
  if (person.taken) return `${person.taken} by email, but confirmed for someone else`;
  if (person.asked) return `Asks to be ${person.asked.name}`;
  return `Not found in ${props.plugin.name}`;
}
</script>

<template>
  <section class="mb-people" :aria-label="`People in ${plugin.name}`">
    <h3>Who you are in {{ plugin.name }}</h3>
    <div class="mb-people__box">
      <p v-if="!me && loadProblem" class="mb-people__line" role="alert">
        {{ loadProblem }}
        <MercbotPill @click="load">Try again</MercbotPill>
      </p>
      <v-skeleton-loader v-else-if="!me" type="text" class="mb-people__loading" aria-label="Checking who you are" />
      <template v-else-if="me.person">
        <p class="mb-people__line">
          <strong>{{ me.person.name }}</strong><template v-if="me.via === 'email'">, by your email address</template><template v-else>, picked and confirmed</template>.
          Your bots read only your {{ plugin.name }} teams: {{ me.person.teams.map((team) => team.name).join(", ") || "none yet" }}.
        </p>
        <MercbotPill v-if="me.via === 'picked'" v-pending="busy" @click="forget('me')">That's not me</MercbotPill>
      </template>
      <template v-else-if="me.asked">
        <p class="mb-people__line">You picked <strong>{{ me.asked.name }}</strong>. An owner or admin of the home confirms it before your bots read {{ plugin.name }}.</p>
        <MercbotPill v-pending="busy" @click="forget('me')">Cancel</MercbotPill>
      </template>
      <template v-else>
        <p class="mb-people__line">
          <template v-if="me.taken">{{ plugin.name }}'s user with your email address, {{ me.taken }}, is confirmed for someone else: an owner or admin sorts it out.</template>
          <template v-else-if="me.gone">The {{ plugin.name }} user confirmed for you, {{ me.gone }}, is gone. Pick yourself again.</template>
          <template v-else>No {{ plugin.name }} user has your email address, so your bots read nothing there. Find yourself and pick; {{ managesHome ? "as an owner or admin, it's confirmed at once" : "an owner or admin confirms it" }}.</template>
        </p>
        <form v-if="!me.taken" class="mb-people__search" @submit.prevent="search">
          <v-text-field v-model="words" class="mb-people__words" :aria-label="`Find yourself in ${plugin.name}`" placeholder="Your name or email" maxlength="100" variant="outlined" density="compact" hide-details />
          <MercbotPill v-pending="busy" type="submit" :disabled="words.trim().length < 2">Find</MercbotPill>
        </form>
        <ul v-if="found" class="mb-people__list">
          <li v-if="!found.length" class="mb-people__line">No one found.</li>
          <li v-for="user in found" :key="user.id" class="mb-people__row">
            <span>{{ user.name }}<span class="mb-people__sub">{{ user.email }}</span></span>
            <MercbotPill v-pending="busy" @click="pick(user)">This is me</MercbotPill>
          </li>
        </ul>
      </template>
      <span v-if="problem" class="mb-people__problem" role="alert">{{ problem }}</span>
    </div>

    <template v-if="managesHome && people.length">
      <h3>People</h3>
      <ul class="mb-people__box mb-people__list">
        <li v-for="person in people" :key="person.id" class="mb-people__row">
          <span>{{ person.name }}<span class="mb-people__sub">{{ state(person) }}</span></span>
          <template v-if="person.asked">
            <MercbotPill v-pending="busy" tone="dark" @click="confirm(person)">Confirm</MercbotPill>
            <MercbotPill v-pending="busy" @click="forget(person.id)">Refuse</MercbotPill>
          </template>
          <MercbotPill v-else-if="person.via === 'picked'" v-pending="busy" @click="forget(person.id)">Undo</MercbotPill>
        </li>
        <li v-if="more" class="mb-people__line">{{ more }} more {{ more === 1 ? "person isn't" : "people aren't" }} checked yet: each is found by email address when they open this page.</li>
      </ul>
    </template>
  </section>
</template>

<style scoped src="./MercbotCredentials.css"></style>
<style scoped>
.mb-people__loading {
  background: transparent;
}
</style>
