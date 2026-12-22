<script setup>
import { computed } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotMemberCard from "./MercbotMemberCard.vue";
import { MEMBER_CARD_EMITS, memberCardListeners, memberOf } from "./memberCards.js";

// A bot's card as a card (amazing mode, D-322; plan item 35): the member card Classic shows in its Details
// (MercbotMemberCard.vue: its name renamed in place, its template, Instructions, Knowledge, Files and Library, Change
// template among them), on the shared dialog frame, so it comes up in the chat as a card, and is the dialog anywhere
// there's no place for cards. It's opened by the bot's id (memberCards.js useMemberCards().openBotCard), beside whatever
// chat is open, so it shows the bot as the home's team has it, not one chat's view of it. Messaging the bot or opening
// a chat from it goes there and puts the card away.
const props = defineProps({
  open: { type: Boolean, required: true },
  botId: { type: String, default: "" },
  // The home's bots (useTeam) and the person's chats, for the chats they share.
  teamBots: { type: Array, default: () => [] },
  chats: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  manages: { type: Boolean, default: false },
  mood: { type: String, default: "idle" }
});
const emit = defineEmits(["close", ...MEMBER_CARD_EMITS]);

const member = computed(() => (props.botId ? memberOf("bot", props.botId, { teamBots: props.teamBots }) : null));
const title = computed(() => (member.value ? `${member.value.bot.name}'s card` : "Bot's card"));
const listeners = {
  ...memberCardListeners(emit, () => props.botId),
  message: (value) => { emit("message", value); emit("close"); },
  "open-chat": (chatId) => { emit("open-chat", chatId); emit("close"); }
};
</script>

<template>
  <MercbotDialogFrame :open="open" :title="title" :width="560" :frame="{ class: 'mb-bot-card' }" @close="emit('close')">
    <MercbotMemberCard
      v-if="member"
      :key="botId"
      :member="member"
      :chat="null"
      :chats="chats"
      :me="me"
      :home-name="homeName"
      :manages="manages"
      :mood="mood"
      :all-bots="teamBots"
      v-on="listeners"
    />
    <p v-else class="mb-bot-card__gone">This bot isn't in {{ homeName }} any more.</p>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-bot-card__gone {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
