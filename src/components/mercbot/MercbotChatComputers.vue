<script setup>
import { computed, inject, ref, watch } from "vue";
import MercbotChatComputer from "./MercbotChatComputer.vue";
import { saidByServer } from "./accountApi.js";
import { chatRights } from "./chatMenus.js";
import { computerApi } from "./computerApi.js";
import { useSharedScreen } from "./sharedScreen.js";
import { MERCBOT_CHAT_KEY } from "./shellChat.js";

// A chat's one computer (D14, D16, D-197), run by its leader bot, for Chat details and a direct chat's bot card. Its
// status is read when it's shown and again when `computerNews` (the shell's count per chat's computer, by chat id) says
// it changed, when the computer's own state moves (a start ending), or when Try again asks after it failed (a failure is told once, not with each news while it lasts); Hand
// back is sent here, once however often it's pressed, and its line shown in the chat. Reset is for the home's owners and admins, the
// chat's maker, and in a direct chat its person (as the server allows).
const props = defineProps({
  chat: { type: Object, required: true },
  me: { type: String, default: "" },
  homeName: { type: String, default: "this home" },
  // Whether the person is one of the home's owners or admins.
  manages: { type: Boolean, default: false },
  computerNews: { type: Object, default: () => ({}) }
});
const emit = defineEmits(["open-live", "failure"]);
/** @type {import("./shellChat.js").ShellChat} */
const shellChat = inject(MERCBOT_CHAT_KEY);

const chatId = computed(() => String(props.chat.id));
const hasBots = computed(() => Boolean(props.chat.bots?.length));

// The computer's status, "failed" when it didn't load, null until it comes.
const status = ref(null);
const handingBack = ref(false);
const resetting = ref(false);
// A Turn on or Turn off under way: "on", "off" or "".
const turning = ref("");
// A direct chat's one person is its person.
const canReset = computed(() => (props.chat.directBotId
  ? props.manages || (props.chat.people || []).some((person) => Boolean(props.me) && String(person.userId) === String(props.me))
  : chatRights(props.chat, { me: props.me, manages: props.manages }).removeMembers));
// Only the newest read shows: one asked before it (an older news count, another chat) that answers after it is dropped.
let asked = 0;
async function read() {
  const ask = ++asked;
  try {
    const answer = await computerApi.status(chatId.value);
    if (ask === asked) status.value = answer;
  } catch (error) {
    if (ask !== asked) return;
    // Told once: a news count moving while it still doesn't load reads it again without saying so again.
    const told = status.value === "failed";
    status.value = "failed";
    if (!told) emit("failure", error);
  }
}
// Read again for another chat, or when its news count moves: another chat's news changes nothing here.
watch(() => `${chatId.value} ${hasBots.value} ${props.computerNews[chatId.value] || 0}`, () => {
  if (hasBots.value) read();
}, { immediate: true });

// The computer's own state, followed while the panel shows (its one stream, sharedScreen.js, no picture): a start that
// ends, or the computer going to sleep, reads its status again, so Starting… becomes On (or Off) as it happens.
const { state: streamed, heard } = useSharedScreen(chatId, { active: hasBots });
watch(() => heard.value && streamed.value, (now) => {
  const shown = status.value && status.value !== "failed" ? status.value.state : "";
  if (now && shown && now !== shown) read();
});

function retry() {
  status.value = null;
  read();
}

async function handBack() {
  if (handingBack.value) return;
  handingBack.value = true;
  try {
    const result = await computerApi.handBack(chatId.value);
    shellChat.appendMessages(chatId.value, result.messages || []);
    await read();
  } catch (error) {
    shellChat.reportFailure(saidByServer(error, "That didn't hand back. Try again."), error);
  } finally {
    handingBack.value = false;
  }
}
// Reset's answer is the computer as it is now: a read asked before it, answering after it, is dropped, as an older read is.
async function reset() {
  if (resetting.value) return;
  const ask = ++asked;
  resetting.value = true;
  try {
    const answer = await computerApi.reset(chatId.value);
    if (ask === asked) status.value = answer;
  } catch (error) {
    shellChat.reportFailure(saidByServer(error, "That computer didn't reset. Try again."), error);
  } finally {
    resetting.value = false;
  }
}

// Turn on (a person's own wake) and Turn off (plan item 14): each answers the computer as it is now, shown as Reset's is;
// a refusal (someone else is using it, a paused home) says why.
async function turn(way) {
  if (turning.value) return;
  const ask = ++asked;
  turning.value = way;
  try {
    const answer = way === "on" ? await computerApi.wake(chatId.value) : await computerApi.sleep(chatId.value);
    if (ask === asked) status.value = answer;
  } catch (error) {
    shellChat.reportFailure(saidByServer(error, way === "on" ? "That computer didn't turn on. Try again." : "That computer didn't turn off. Try again."), error);
  } finally {
    turning.value = "";
  }
}
</script>

<template>
  <section class="mb-chat-computers" aria-label="This chat's computer">
    <p v-if="!hasBots" class="mb-chat-computers__none">No bots in this chat, so its computer isn't used.</p>
    <MercbotChatComputer
      v-else
      :chat="chat"
      :me="me"
      :home-name="homeName"
      :status="status === 'failed' ? null : status"
      :failed="status === 'failed'"
      :handing-back="handingBack"
      :can-reset="canReset"
      :resetting="resetting"
      :turning="turning"
      @open-live="emit('open-live', $event)"
      @hand-back="handBack"
      @reset="reset"
      @retry="retry"
      @turn-on="turn('on')"
      @turn-off="turn('off')"
    />
  </section>
</template>

<style scoped>
.mb-chat-computers__none {
  margin: 0;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
