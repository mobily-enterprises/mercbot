<script setup>
import { computed, inject, ref } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPill from "./MercbotPill.vue";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { chatRights } from "./chatMenus.js";
import { chatsApi } from "./chatsApi.js";
import { hireRequest, hireStanding } from "./hireCard.js";
import { MERCBOT_CHAT_KEY } from "./shellChat.js";

// The Hire card (plan item 42, C-BOT-01): the bots a bot suggests when the person asks for help (the server's
// propose_bots), each as its face, name, tag and one line, with an Add only the person it's for presses. Nothing is
// added without it: Add puts that one bot in the home through Add bots' own route (hireCard.js), and the home's bots
// update from the server's news, as after Add bots. A bot already in the home says so; one added here says Added. In a
// room the person may bring bots into, the hired bot walks into that room too, through the room's own Add a bot route.
const props = defineProps({
  message: { type: Object, required: true },
  // The person looking.
  me: { type: String, default: "" },
  // The home's bots (null while they load): a Mercbot template one of them follows reads as already here.
  bots: { type: Array, default: null },
  // The chat the card is in: a room the person may add bots to (chatRights) is where a hired bot walks in.
  chat: { type: Object, default: null }
});
/** @type {import("./shellChat.js").ShellChat} */
const shell = inject(MERCBOT_CHAT_KEY);

const body = computed(() => props.message.body);
const forMe = computed(() => String(body.value.for?.id ?? "") === props.me);
// The bots this card added, by their key, while it's shown (the server keeps no note of them).
const added = ref(new Set());
const adding = ref("");
const failed = ref("");
const standings = computed(() => new Map((body.value.bots || []).map((bot) => [bot.key, hireStanding(bot, { added: added.value, bots: props.bots })])));
const anyOpen = computed(() => [...standings.value.values()].includes("open"));
const STATES = Object.freeze({ added: "Added", here: "Already here", away: "Here, archived" });
// A room (never a direct chat) the person may bring bots into, as its Invite a bot offers.
const room = computed(() => (props.chat && chatRights(props.chat, { me: props.me, manages: false }).addBots ? props.chat : null));

/**
 * Adds one suggested bot, one at a time, then walks it into the room the card is in; a refusal is said in the server's
 * words, and its Add stays to try again. A bot hired that the room then refused stays hired, and the card says so.
 */
async function add(bot) {
  if (adding.value || !forMe.value || standings.value.get(bot.key) !== "open") return;
  adding.value = bot.key;
  failed.value = "";
  try {
    const hired = await botsApi.addBots({ bots: [hireRequest(bot)] });
    added.value = new Set([...added.value, bot.key]);
    const botId = hired?.added?.[0];
    if (room.value && botId) await walkIn(bot, String(botId));
  } catch (error) {
    failed.value = saidByServer(error, `${bot.name} couldn't be added. Try again.`);
  } finally {
    adding.value = "";
  }
}

async function walkIn(bot, botId) {
  try {
    const result = await chatsApi.addBot(String(room.value.id), botId);
    if (result?.chat) shell.updateChat(result.chat);
  } catch (error) {
    failed.value = `${bot.name} is in the home, but couldn't come into this room: ${saidByServer(error, "Try again from the room's Invite a bot.")}`;
  }
}
</script>

<template>
  <section class="mb-card mb-hire" :aria-label="body.text">
    <p class="mb-hire__why">{{ body.text }}</p>
    <ul class="mb-hire__bots">
      <li v-for="bot in body.bots" :key="bot.key" class="mb-hire__bot">
        <MercbotAvatar :bot="{ id: bot.key, name: bot.name, shape: bot.shape, color: bot.color }" :size="40" still />
        <div class="mb-hire__about">
          <p class="mb-hire__title"><span class="mb-hire__name">{{ bot.name }}</span> <span class="mb-hire__tag">{{ bot.tag }}</span></p>
          <p class="mb-hire__line">{{ bot.description }}</p>
        </div>
        <span v-if="STATES[standings.get(bot.key)]" class="mb-hire__state">{{ STATES[standings.get(bot.key)] }}</span>
        <MercbotPill
          v-else-if="forMe"
          v-pending="adding === bot.key"
          class="mb-hire__add"
          tone="dark"
          :disabled="Boolean(adding) && adding !== bot.key"
          :aria-label="`Add ${bot.name}`"
          @click="add(bot)"
        >
          Add
        </MercbotPill>
      </li>
    </ul>
    <p v-if="!forMe && anyOpen" class="mb-hire__only">Only {{ body.for?.name || "the person it's for" }} can add these bots.</p>
    <p v-if="failed" class="mb-hire__failed" role="alert">{{ failed }}</p>
  </section>
</template>

<style scoped>
.mb-hire__why {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.mb-hire__bots {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}

.mb-hire__bot {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
}

/* Add is a tap on a phone: at least 44 px tall, as every tap target in amazing mode (plan, phone rules). */
.mb-hire__add {
  min-height: 44px;
}

.mb-hire__about {
  flex: 1;
  min-width: 0;
}

.mb-hire__title,
.mb-hire__line {
  margin: 0;
}

.mb-hire__name {
  font-weight: 600;
}

.mb-hire__tag,
.mb-hire__line,
.mb-hire__state,
.mb-hire__only {
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-hire__only {
  margin: 12px 0 0;
}

.mb-hire__failed {
  margin: 8px 0 0;
  font-size: 13px;
  color: rgb(var(--v-theme-error));
}
</style>
