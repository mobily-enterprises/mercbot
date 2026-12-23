<script setup>
import { defineAsyncComponent } from "vue";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import extensions from "./extensions.js";
import { MEMBER_CARD_EMITS, useMemberCards } from "./memberCards.js";
import { nextSetupCard } from "./setupCards.js";

// Amazing mode's cards beyond the Room card (D-322), each on the shared frame, so a card in the chat: the Invitation
// card (plan item 6), a bot's and a person's card (item 35, asked for by a figure's peek or Mercbot), a person's Take out
// asked first and a file dropped on a bot offered as its knowledge (item 30), and the notice board's pinned card
// (item 29); the pocket's People, Notifications, Home files and a copy's own card (item 16, extensions.js
// `amazingPocket`: a component taking v-model and `failure`). Which shows is the shell's `cards` state
// (useAmazingShell.js), each closing by its `close(name)`; what a card does goes up as the Room card's does, for the
// shell to run, and `go` a home to go to. The Find card (item 39) says what it picked, or asked Mercbot, as `act`, for the
// shell's one dispatcher (amazingActs.js), putting itself away. Mercbot's welcomes and the setup cards (item 13) too: a
// welcome's offer goes up as the Find card's Ask Mercbot does; the setup cards done, a copy's own card that follows them
// (extensions.js `amazingSetupCards`) goes up as the pocket's do, as the dispatcher's `extra`.
const MercbotInvitationCard = defineAsyncComponent(() => import("./MercbotInvitationCard.vue"));
const MercbotBotCard = defineAsyncComponent(() => import("./MercbotBotCard.vue"));
const MercbotPersonCard = defineAsyncComponent(() => import("./MercbotPersonCard.vue"));
const MercbotKnowledgeOfferCard = defineAsyncComponent(() => import("./MercbotKnowledgeOfferCard.vue"));
const MercbotPinnedCard = defineAsyncComponent(() => import("./MercbotPinnedCard.vue"));
const MercbotPeopleCard = defineAsyncComponent(() => import("./MercbotPeopleCard.vue"));
const MercbotHomeFilesCard = defineAsyncComponent(() => import("./MercbotHomeFilesCard.vue"));
const MercbotNotificationsCard = defineAsyncComponent(() => import("./MercbotNotificationsCard.vue"));
const MercbotFindCard = defineAsyncComponent(() => import("./MercbotFindCard.vue"));
const MercbotWelcomeCard = defineAsyncComponent(() => import("./MercbotWelcomeCard.vue"));
const MercbotSetupCards = defineAsyncComponent(() => import("./MercbotSetupCards.vue"));

defineProps({
  // The shell's cards' state (useAmazingShell.js `cards`), and `close(name)` putting one away.
  cards: { type: Object, required: true },
  close: { type: Function, required: true },
  // The chat open: the notice board's room.
  chat: { type: Object, default: null },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  manages: { type: Boolean, default: false },
  teamBots: { type: Array, default: () => [] },
  people: { type: Array, default: () => [] },
  chats: { type: Array, default: () => [] },
  // The home's public rooms the person isn't in, for the Find card.
  publicRooms: { type: Array, default: () => [] }
});
const emit = defineEmits(["go", "act", ...MEMBER_CARD_EMITS]);
const { shown, openPersonCard, closeMemberCard } = useMemberCards();
// What a member's card tells the shell, passed on as it is.
const passed = Object.fromEntries(MEMBER_CARD_EMITS.map((event) => [event, (...args) => emit(event, ...args)]));
/** The setup cards done: put away, then a copy's card after them, if one shows. @param {(name: string) => void} close */
async function setupDone(close) {
  close("setup");
  const entry = await nextSetupCard(extensions.amazingSetupCards);
  if (entry) emit("act", { action: "extra", entry });
}
</script>

<template>
  <MercbotInvitationCard :open="cards.invitations" @close="close('invitations')" @go="emit('go', $event)" />
  <MercbotBotCard
    :open="shown?.kind === 'bot'" :bot-id="shown?.kind === 'bot' ? shown.id : ''" :team-bots="teamBots" :chats="chats" :me="me"
    :home-name="homeName" :manages="manages" v-on="passed" @close="closeMemberCard"
  />
  <MercbotPersonCard
    :open="shown?.kind === 'person'" :user-id="shown?.kind === 'person' ? shown.id : ''" :name="shown?.kind === 'person' ? shown.name : ''"
    :people="people" :chats="chats" :me="me" :home-name="homeName" :manages="manages" v-on="passed" @close="closeMemberCard"
  />
  <MercbotConfirmDialog
    :model-value="Boolean(cards.confirm)" :title="cards.confirm?.title || ''" :confirm-label="cards.confirm?.label || ''"
    @update:model-value="(open) => open || close('confirm')" @confirm="emit('command', cards.confirm.command)"
  />
  <MercbotPinnedCard :open="cards.pinned" :chat="chat" @close="close('pinned')" @open-page="emit('open-page', $event)" />
  <MercbotPeopleCard
    :open="cards.people" :people="people" :me="me" :home-name="homeName" @close="close('people')"
    @card="(userId) => { close('people'); openPersonCard(userId); }" @message="(userId) => { close('people'); emit('open-chat', `person:${userId}`); }"
  />
  <MercbotNotificationsCard :model-value="cards.notifications" @update:model-value="(open) => open || close('notifications')" @notify="emit('notify', $event)" />
  <MercbotHomeFilesCard :open="cards.homeFiles" @close="close('homeFiles')" />
  <MercbotFindCard
    v-if="cards.find" :open="true" :query="cards.find.query" :chats="chats" :public-rooms="publicRooms" :bots="teamBots" :people="people" :me="me"
    @close="close('find')" @pick="(entry) => { close('find'); emit('act', { action: 'found', entry }); }"
    @ask="(line) => { close('find'); emit('act', { action: 'ask', line }); }"
  />
  <component
    :is="cards.extra.component" v-if="cards.extra" :model-value="true" @update:model-value="(open) => open || close('extra')"
    @failure="emit('failure', $event)"
  />
  <!-- First visits and arrivals (plan item 13): a welcome, whose offer goes into the composer, and the setup cards. -->
  <MercbotWelcomeCard :welcome="cards.welcome" @close="close('welcome')" @ask="(line) => { close('welcome'); emit('act', { action: 'ask', line }); }" />
  <MercbotSetupCards v-if="cards.setup" :open="true" :home-name="homeName" @close="close('setup')" @done="setupDone(close)" />
  <MercbotKnowledgeOfferCard
    :open="Boolean(cards.knowledge)" :offer="cards.knowledge" @close="close('knowledge')"
    @failure="emit('failure', $event)" @notify="emit('notify', $event)"
  />
</template>
