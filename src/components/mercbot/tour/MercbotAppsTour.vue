<script setup>
import { computed, defineAsyncComponent, inject, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { appsApi } from "../../apps/appsApi.js";
import { useOpenApps } from "../../apps/useOpenApps.js";
import { notifyNudge } from "../notifyNudge.js";
import { MERCBOT_CHAT_KEY, NO_SHELL_HOLDS } from "../shellChat.js";
import { appsTourApi, replays } from "./appsTourApi.js";
import { EVENT_TITLE } from "./appsTourSteps.js";
import { askOpen, focusMessageBox } from "./tourAnchors.js";
import { useModalOpen } from "./tourModals.js";
import { useAppsTour } from "./useAppsTour.js";

// The apps tour in the shell (D-278): asked of the server once the person's welcome is over (not while the open chat's
// welcome script runs), and run when it says "welcome" or "whats_new"; replayed from Help, the account menu's Take the
// apps tour or the help page's link (`?tour=apps`), without asking or telling the server. Its overlay loads only when
// it runs (Speed pass). While another dialog holds the page (Settings, Add bots, a copy's own) it shows no card and
// takes no focus, starting or resuming at the same card once that closes (tourModals.js); and as a home first opens, it
// isn't asked for until the windows before it have gone, one at a time: a dialog of a part of the shell (shellChat.js
// held), then the notifications question (notifyNudge.asking). It reads the home's Calendar and Calendar's events (never an AI call), opens the phone's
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
/** @type {import("../shellChat.js").ShellChat} */
const shell = inject(MERCBOT_CHAT_KEY, NO_SHELL_HOLDS);
// The windows a first open shows before the tour, one of them showing now.
const firstWindows = computed(() => shell.held() || notifyNudge.asking);

/**
 * The home's Calendar, live (the sample app every home has, D-277), else one at `calendar`, with its bot's name. The name
 * is read from the home's bots each time a card asks for it, so bots that load after the tour started still name it.
 */
async function readCalendar() {
  const { apps } = await appsApi.list();
  const found = apps.find((app) => app.templateKey === "calendar" && app.liveVersionId) || apps.find((app) => app.slug === "calendar");
  if (!found) return null;
  return {
    app: { slug: found.slug, name: found.name, icon: found.icon, color: found.color, picture: found.picture },
    get botName() {
      return props.bots.find((each) => String(each.id) === String(found.botId))?.name || "";
    }
  };
}

const tour = useAppsTour({
  openApps: useOpenApps(props.home),
  readCalendar,
  // How many there are in all, the server's count: the route answers a page of them, and a home that took the tour a few
  // times holds more than a page, the new one past it.
  readEvents: async () => {
    const { records, total } = await appsApi.records("events", { search: EVENT_TITLE });
    return Number(total ?? records.length);
  },
  probe: { askOpen },
  chat: () => {
    const bots = props.chat?.bots || [];
    return bots.length ? { messages: props.messages, me: props.me, botName: bots.length === 1 ? bots[0].name : "" } : null;
  },
  phone: () => props.phone,
  blocked: () => modalOpen.value,
  suggest: (text) => emit("suggest", text),
  focusMessage: () => focusMessageBox(),
  drawer: (open) => emit("drawer", open),
  leave: () => router.push(paths.page("/apps")),
  seen: () => appsTourApi.seen()
});
// Another dialog holding the page (any `aria-modal` one but the tour's own surfaces): the tour waits under it. Made
// after the tour, whose card it reads; followed only while the tour runs, so a page with no tour pays nothing for it.
const modalOpen = useModalOpen(() => tour.card.value?.anchors || [], () => tour.running.value);

// Asked as the shell opens, and again each time a welcome chat's script ends (the welcome that makes the tour due may end
// during this visit) or the windows that held it back have gone, until it has run once this visit, from the server or
// replayed.
let settled = false;
let heldBack = false;
async function ask() {
  if (settled || welcoming.value) return;
  if (firstWindows.value) {
    heldBack = true;
    return;
  }
  try {
    const { show } = await appsTourApi.state();
    if (settled || (show !== "welcome" && show !== "whats_new")) return;
    // A window that opened while the server answered goes first.
    if (firstWindows.value) {
      heldBack = true;
      return;
    }
    settled = true;
    await tour.start(show);
  } catch {
    // Not read: asked again when a welcome ends, or at the next visit.
  }
}
watch(welcoming, (now) => (now ? undefined : ask()));
watch(firstWindows, (now) => {
  if (now || !heldBack) return;
  heldBack = false;
  ask();
});
watch(replays, () => tour.start("replay"));
// Its card shows only while no other dialog holds the page.
const drawn = computed(() => tour.running.value && Boolean(tour.card.value) && !tour.paused.value);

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
    v-if="drawn"
    :card="tour.card.value"
    :counter="tour.counter.value"
    :announcement="tour.announcement.value"
    :phone="phone"
    :focus-tick="tour.focusTick.value"
    @act="tour.act"
    @key="tour.key"
  />
</template>
