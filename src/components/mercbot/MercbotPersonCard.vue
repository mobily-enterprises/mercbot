<script setup>
import { computed } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotMemberCard from "./MercbotMemberCard.vue";
import { MEMBER_CARD_EMITS, memberCardListeners, memberOf } from "./memberCards.js";

// A person's card as a card (amazing mode, D-322; plan item 35): the member card Classic shows in its Details
// (MercbotMemberCard.vue: their face, name and role, Message, Block, and the chats you share), on the shared dialog
// frame, so it comes up in the chat as a card, and is the dialog anywhere there's no place for cards. It's opened by the
// person's id (memberCards.js useMemberCards().openPersonCard), beside whatever chat is open; someone no longer among the
// home's people is shown by the name the page knows them by. Messaging them or opening a chat from it goes there and
// puts the card away.
const props = defineProps({
  open: { type: Boolean, required: true },
  userId: { type: String, default: "" },
  // Their name where the home's people don't list them (someone who left, as a room still names them).
  name: { type: String, default: "" },
  // The home's people (useTeam) and the person's chats, for the chats they share.
  people: { type: Array, default: () => [] },
  chats: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  manages: { type: Boolean, default: false }
});
const emit = defineEmits(["close", ...MEMBER_CARD_EMITS]);

const member = computed(() => (props.userId ? memberOf("person", props.userId, { people: props.people }, props.name) : null));
const title = computed(() => {
  const name = member.value?.person.name;
  if (!name) return "Their card";
  return String(member.value.person.id) === String(props.me) ? "Your card" : `${name}'s card`;
});
const listeners = {
  ...memberCardListeners(emit, () => ""),
  message: (value) => { emit("message", value); emit("close"); },
  "open-chat": (chatId) => { emit("open-chat", chatId); emit("close"); }
};
</script>

<template>
  <MercbotDialogFrame :open="open" :title="title" :width="560" :frame="{ class: 'mb-person-card' }" @close="emit('close')">
    <MercbotMemberCard
      v-if="member"
      :key="userId"
      :member="member"
      :chat="null"
      :chats="chats"
      :me="me"
      :home-name="homeName"
      :manages="manages"
      v-on="listeners"
    />
  </MercbotDialogFrame>
</template>
