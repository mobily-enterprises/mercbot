<script setup>
import { computed, defineAsyncComponent, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { appsApi } from "../../apps/appsApi.js";
import { useOpenApps } from "../../apps/useOpenApps.js";
import { appsTourApi, replays } from "./appsTourApi.js";
import { EVENT_TITLE } from "./appsTourSteps.js";
import { askOpen, focusMessageBox } from "./tourAnchors.js";
import { useAppsTour } from "./useAppsTour.js";

// The apps tour in the shell (D-278): asked of the server once the person's welcome is over (not while the open chat's
// welcome script runs), and run when it says "welcome" or "whats_new"; replayed from Help, the account menu's Take the
// apps tour or the help page's link (`?tour=apps`), without asking or telling the server. Its overlay loads only when
// it runs (Speed pass). It reads the home's Calendar and Calendar's events (never an AI call), opens the phone's
// sidebar (`drawer`) and puts the one suggested message in the chat's box (`suggest`) for the person to send.
const props = defineProps({
  home: { type: String, required: true },
  phone: { type: Boolean, default: false },
  // The open chat's welcome step (its onboardingStep), "" with none.
  welcomeStep: { type: String, default: "" },
  // The open chat (its `bots`, each { name }), its messages, and the person.
  chat: { type: Object, default: null },
  messages: { type: Array, default: () => [] },
  me: { type: String, default: "" },
  // The home's bots, for the name of Calendar's own bot.
  bots: { type: Array, default: () => [] }
});
const emit = defineEmits(["drawer", "suggest"]);
const MercbotTourOverlay = defineAsyncComponent(() => import("./MercbotTourOverlay.vue"));
// The welcome chat's script is still running; once it only waits to nudge about Gmail (await-nudge) it has said all it
// says, as the server counts it (D-278).
const welcoming = computed(() => Boolean(props.welcomeStep) && props.welcomeStep !== "await-nudge");

const route = useRoute();
const router = useRouter();
const paths = usePaths();

/** The home's Calendar, live (the sample app every home has, D-277), else one at `calendar`, with its bot's name. */
async function readCalendar() {
  const { apps } = await appsApi.list();
  const found = apps.find((app) => app.templateKey === "calendar" && app.liveVersionId) || apps.find((app) => app.slug === "calendar");
  if (!found) return null;
  const bot = props.bots.find((each) => String(each.id) === String(found.botId));
  return { app: { slug: found.slug, name: found.name, icon: found.icon, color: found.color, picture: found.picture }, botName: bot?.name || "" };
}

const tour = useAppsTour({
  openApps: useOpenApps(props.home),
  readCalendar,
  readEvents: async () => (await appsApi.records("events", { search: EVENT_TITLE })).records.map((record) => String(record.id)),
  probe: { askOpen },
  chat: () => {
    const bots = props.chat?.bots || [];
    return bots.length ? { messages: props.messages, me: props.me, botName: bots.length === 1 ? bots[0].name : "" } : null;
  },
  phone: () => props.phone,
  suggest: (text) => emit("suggest", text),
  focusMessage: () => focusMessageBox(),
  drawer: (open) => emit("drawer", open),
  leave: () => router.push(paths.page("/apps")),
  seen: () => appsTourApi.seen()
});

// Asked as the shell opens, and again each time a welcome chat's script ends (the welcome that makes the tour due may end
// during this visit), until it has run once this visit, from the server or replayed.
let settled = false;
async function ask() {
  if (settled || welcoming.value) return;
  try {
    const { show } = await appsTourApi.state();
    if (settled || (show !== "welcome" && show !== "whats_new")) return;
    settled = true;
    await tour.start(show);
  } catch {
    // Not read: asked again when a welcome ends, or at the next visit.
  }
}
watch(welcoming, (now) => (now ? undefined : ask()));
watch(replays, () => tour.start("replay"));

onMounted(() => {
  if (route.query?.tour !== "apps") {
    ask();
    return;
  }
  const { tour: _replay, ...rest } = route.query;
  router.replace({ query: rest });
  settled = true;
  tour.start("replay");
});
</script>

<template>
  <MercbotTourOverlay
    v-if="tour.running.value && tour.card.value"
    :card="tour.card.value"
    :counter="tour.counter.value"
    :announcement="tour.announcement.value"
    :phone="phone"
    :focus-tick="tour.focusTick.value"
    @act="tour.act"
    @key="tour.key"
  />
</template>
