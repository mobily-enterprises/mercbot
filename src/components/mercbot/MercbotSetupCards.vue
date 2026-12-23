<script setup>
import { computed, ref, watch } from "vue";
import AppTile from "../apps/AppTile.vue";
import { appsApi } from "../apps/appsApi.js";
import { templatesApi } from "../templates/templatesApi.js";
import { appsChanged } from "../apps/usePinnedApps.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { SETUP_STEPS, appChoices, crewChoices, setUpPicks, setupSummary, togglePick } from "./setupCards.js";

// Setting a home up as cards in Mercbot's chat (amazing mode, plan item 13, J1; setupCards.js): Pick apps, its tiles
// ticked with a tap, then Pick your crew, each bot's face with its one line, then Add to home, which sets the picks up
// in front of the person, each ticking off as it arrives (its app in BotApp Center, its bot in Go to a room),
// and then says what arrived. On the shared frame, so a card in the chat (chatCardHost.js), under Mercbot's line. What
// the home has already is shown there, and can't be picked again; nothing is replaced or taken away. Back goes to the
// card before; Not now puts them away (the shell's dispatcher brings them back by its "setup" action: the menu's Add
// apps and bots, Mercbot's show_card setup). Closed once the picks are set up, it says `done`, so a copy's own card can
// follow (extensions.js `amazingSetupCards`); else `close`.
const props = defineProps({
  open: { type: Boolean, required: true },
  homeName: { type: String, default: "" }
});
const emit = defineEmits(["close", "done"]);

// "apps", "crew", "setting" while the picks are set up, "done" once they are.
const stage = ref("apps");
const choices = ref({ apps: [], crew: [] });
const loading = ref(false);
const problem = ref("");
const picks = ref({ apps: [], crew: [] });
const states = ref({});

/** Reads the ready-made apps and bots, with what the home has of each. */
async function load() {
  loading.value = true;
  problem.value = "";
  try {
    const [{ templates: apps = [] }, { apps: homeApps = [] }, { templates: bots = [] }, { bots: homeBots = [] }] =
      await Promise.all([appsApi.templates(), appsApi.list(), templatesApi.gallery(), botsApi.list()]);
    choices.value = { apps: appChoices(apps, homeApps), crew: crewChoices(bots, homeBots) };
  } catch (error) {
    problem.value = saidByServer(error, "The ready-made apps and bots didn't load.");
  } finally {
    loading.value = false;
  }
}
watch(() => props.open, (open) => {
  if (!open) return;
  stage.value = "apps";
  picks.value = { apps: [], crew: [] };
  states.value = {};
  load();
}, { immediate: true });

const step = computed(() => SETUP_STEPS.find((each) => each.key === stage.value) || null);
const title = computed(() => step.value?.title || (stage.value === "done" ? "All set" : "Setting up"));
const intro = computed(() => (stage.value === "apps" ? `Let's set up ${props.homeName || "your home"}.` : ""));
const items = computed(() => (stage.value === "crew" ? choices.value.crew : choices.value.apps));
const picked = computed(() => (stage.value === "crew" ? picks.value.crew : picks.value.apps));
/** Whether a tile shows ticked: picked now, or the home's already. */
const ticked = (item) => item.there || picked.value.includes(item.id);

/** A tile tapped: ticked or not. */
function toggle(item) {
  const key = stage.value === "crew" ? "crew" : "apps";
  picks.value = { ...picks.value, [key]: togglePick(picks.value[key], item) };
}

/** On to Pick your crew; from it, Add to home. */
async function next() {
  if (stage.value === "apps") {
    stage.value = "crew";
    return;
  }
  if (stage.value !== "crew") return;
  stage.value = "setting";
  await setUpPicks({ apps: picks.value.apps, bots: picks.value.crew }, (id, state) => { states.value = { ...states.value, [id]: state }; }, {
    installApp: (key) => appsApi.installTemplate(key, false),
    addBots: (slugs) => botsApi.addBots({ bots: slugs.map((slug) => ({ library: slug })) })
  });
  // Everything showing the home's apps reads them again (the bubbles, BotApp Center).
  appsChanged();
  stage.value = "done";
}
const back = () => { stage.value = "apps"; };
const summary = computed(() => setupSummary(states.value));
// Each pick being set up, with its name and where it's at.
const progress = computed(() => Object.entries(states.value).map(([id, state]) => {
  const [kind, key] = id.split(":");
  const item = (kind === "bot" ? choices.value.crew : choices.value.apps).find((each) => each.id === key);
  return { id, name: item?.name || key, state };
}));
const STATE_WORDS = Object.freeze({ working: "Adding…", done: "Added", draft: "Added as a draft", failed: "Didn't go in" });
function close() {
  if (stage.value === "done") emit("done");
  else if (stage.value !== "setting") emit("close");
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="title" :intro="intro" :width="640" :persistent="stage === 'setting'" @close="close">
    <div class="mb-setup">
      <template v-if="step">
        <p class="mb-setup__line">{{ step.line }}</p>
        <p v-if="loading" class="mb-setup__line" role="status">Loading…</p>
        <p v-else-if="problem" class="mb-setup__problem" role="alert">
          {{ problem }} <MercbotPill @click="load">Try again</MercbotPill>
        </p>
        <div v-else class="mb-setup__tiles" role="group" :aria-label="step.title">
          <button
            v-for="item in items"
            :key="item.id"
            type="button"
            class="mb-setup__tile"
            :class="{ 'mb-setup__tile--ticked': ticked(item) }"
            :aria-pressed="ticked(item) ? 'true' : 'false'"
            :disabled="item.there"
            @click="toggle(item)"
          >
            <AppTile v-if="stage === 'apps'" :icon="item.look.icon" :color="item.look.color" :size="44" />
            <MercbotAvatar v-else :bot="item.look" :size="44" still />
            <span class="mb-setup__about">
              <span class="mb-setup__name">{{ item.name }}</span>
              <span class="mb-setup__text">{{ item.text }}</span>
              <span v-if="item.there" class="mb-setup__there">In your home</span>
            </span>
            <v-icon v-if="ticked(item)" class="mb-setup__tick" icon="$check" size="18" aria-hidden="true" />
          </button>
        </div>
      </template>
      <ul v-else-if="stage === 'setting'" class="mb-setup__progress" aria-live="polite">
        <li v-for="entry in progress" :key="entry.id"><span>{{ entry.name }}</span> <span class="mb-setup__state">{{ STATE_WORDS[entry.state] }}</span></li>
      </ul>
      <div v-else class="mb-setup__done" role="status">
        <p class="mb-setup__line">{{ summary.text }}</p>
        <p v-if="summary.failed" class="mb-setup__problem">{{ summary.failed }}</p>
      </div>
    </div>
    <template #actions>
      <template v-if="stage === 'apps'">
        <MercbotPill @click="close">Not now</MercbotPill>
        <MercbotPill tone="dark" :disabled="loading" @click="next">Next</MercbotPill>
      </template>
      <template v-else-if="stage === 'crew'">
        <MercbotPill @click="back">Back</MercbotPill>
        <MercbotPill tone="dark" @click="next">Add to home</MercbotPill>
      </template>
      <MercbotPill v-else-if="stage === 'done'" tone="dark" @click="close">Done</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-setup {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mb-setup__line {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-setup__problem {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 14px;
  color: rgb(var(--v-theme-error));
}

/* The tiles: drawn, at least 88 px, two to a row on a computer and one on a phone. */
.mb-setup__tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 8px;
}

.mb-setup__tile {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-height: 88px;
  padding: 12px 36px 12px 12px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 16px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  text-align: left;
  cursor: pointer;
  transition: transform var(--mb-setup-ms, 200ms) cubic-bezier(0.4, 0, 0.2, 1);
}

.mb-setup__tile:active:not(:disabled) {
  transform: scale(0.96);
}

.mb-setup__tile:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-setup__tile:disabled {
  cursor: default;
}

.mb-setup__tile--ticked {
  border-color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-secondary-container));
  color: rgb(var(--v-theme-on-secondary-container));
}

.mb-setup__about {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.mb-setup__name {
  font-size: 14px;
  font-weight: 600;
}

.mb-setup__text {
  font-size: 13px;
  line-height: 18px;
}

.mb-setup__there {
  font-size: 12px;
  font-weight: 600;
}

.mb-setup__tick {
  position: absolute;
  top: 10px;
  right: 10px;
  color: rgb(var(--v-theme-primary));
}

.mb-setup__progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 14px;
}

.mb-setup__state {
  color: rgb(var(--v-theme-on-surface-variant));
}

@media (prefers-reduced-motion: reduce) {
  .mb-setup__tile {
    transition: none;
  }
}
</style>
