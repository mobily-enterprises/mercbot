<script setup>
import { computed, ref, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import { templatesApi } from "../templates/templatesApi.js";
import { useBotApps } from "./useBotApps.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotTemplateTag from "./MercbotTemplateTag.vue";
import { botsApi } from "./botsApi.js";
import { saidByServer } from "./accountApi.js";
import { TEAM_INTRO, addLabel, appOf, appsFor, botsToAdd, teamGroups } from "./teamChoice.js";
import { toggled } from "./useBotPlan.js";

// Teams (D-105), as Add bots' A ready-made set shows them (D-109): first Mercbot's teams as cards under For home and
// life and For work, each a situation with its line, its bots' faces and how many, and "Want one made to fit?", which
// goes to Describe what you need; then the team chosen, its bots each
// with its name, look, tag and line, all ticked. A bot the home already has on the same template says "Already in this
// home" and isn't added. Someone who may set up apps also gets the app a bot works with, as One bot offers it, and
// is told beside the bot, with Try again, when the home's apps couldn't be read. Add N
// bots asks the dialog to add the ones ticked to the team (useNewBot.js addTeam); while it runs it is pending (v-pending),
// keeping the keyboard's place, and takes no second press.
const props = defineProps({
  busy: { type: Boolean, default: false },
  error: { type: String, default: "" }
});
// The team on screen, or "" for the list of teams.
const teamId = defineModel("team", { type: String, default: "" });
const emit = defineEmits(["add", "back", "describe"]);

const gallery = ref(null);
// Why the sets, or a set's bots, didn't load: the server's refusal, else Mercbot's words; "" while nothing failed.
const listFailed = ref("");
const team = ref(null);
const teamFailed = ref("");
const unticked = ref(new Set());
// The apps a team's bots work with, by key, when the person may set them up, why they couldn't be checked, as Suggested
// bots says it ("" while nothing failed), and those left out.
const { apps, problem: appsProblem, load: loadApps } = useBotApps();
const withoutApp = ref(new Set());

const groups = computed(() => teamGroups(gallery.value?.teams || []));
const looks = computed(() => new Map((gallery.value?.templates || []).map((template) => [template.slug, template])));
const facesOf = (entry) => entry.templates.map((slug) => looks.value.get(slug)).filter(Boolean);
const adding = computed(() => botsToAdd(team.value, unticked.value));
const tagOf = (bot) => ({ template: { tag: bot.tag, source: "library", description: bot.description } });

async function loadTeams() {
  listFailed.value = "";
  try {
    gallery.value = await templatesApi.gallery();
  } catch (error) {
    listFailed.value = saidByServer(error, "The sets couldn't be loaded.");
  }
}

async function loadTeam(id) {
  team.value = null;
  teamFailed.value = "";
  unticked.value = new Set();
  withoutApp.value = new Set();
  try {
    const read = await botsApi.team(id);
    if (teamId.value !== id) return;
    team.value = read;
  } catch (error) {
    if (teamId.value === id) teamFailed.value = saidByServer(error, "That set couldn't be loaded.");
    return;
  }
  if (team.value.bots.some((bot) => bot.appTemplate)) await loadApps();
}

watch(teamId, (id) => {
  if (id) loadTeam(id);
  else if (!gallery.value) loadTeams();
}, { immediate: true });

function tick(slug) {
  unticked.value = toggled(unticked.value, slug);
}

function tickApp(slug) {
  withoutApp.value = toggled(withoutApp.value, slug);
}

function back() {
  if (props.busy) return;
  if (teamId.value) teamId.value = "";
  else emit("back");
}

/** The action: the team's ticked bots, and the apps to set up for them, each once. */
function add() {
  if (!adding.value.length || props.busy) return;
  emit("add", {
    teamId: team.value.id,
    templates: adding.value.map((bot) => bot.slug),
    apps: appsFor(adding.value, apps.value, withoutApp.value)
  });
}

defineExpose({ back, add });
</script>

<template>
  <div class="mb-ctemp__scroll">
    <template v-if="!teamId">
      <p class="mb-team__intro">{{ TEAM_INTRO }}</p>
      <button type="button" class="mb-team__describe" @click="emit('describe')">
        Want one made to fit? Describe what you need <v-icon icon="$chevronRight" size="16" />
      </button>
      <div v-if="listFailed" class="mb-ctemp__state" role="alert">
        <p>{{ listFailed }}</p>
        <MercbotPill @click="loadTeams">Try again</MercbotPill>
      </div>
      <div v-else-if="!gallery" class="mb-ctemp__loading" aria-busy="true" aria-label="Loading the sets">
        <v-skeleton-loader v-for="row in 3" :key="row" type="list-item-avatar-two-line" />
      </div>
      <template v-else>
        <section v-for="group in groups" :key="group.for" class="mb-team__group" :aria-label="group.name">
          <h3 class="mb-team__group-name">{{ group.name }}</h3>
          <div class="mb-team__list">
            <button v-for="entry in group.teams" :key="entry.id" type="button" class="mb-team__choice" @click="teamId = entry.id">
              <span class="mb-team__text">
                <strong>{{ entry.name }}</strong>
                <span class="mb-team__line">{{ entry.description }}</span>
                <span class="mb-team__faces" aria-hidden="true">
                  <MercbotAvatar v-for="face in facesOf(entry)" :key="face.slug" :bot="{ id: `face-${face.slug}`, name: face.name, color: face.color, shape: face.shape }" :size="22" still />
                  <span class="mb-team__count">{{ entry.templates.length }} bots</span>
                </span>
              </span>
              <v-icon icon="$chevronRight" size="18" />
            </button>
          </div>
        </section>
      </template>
    </template>

    <template v-else>
      <div v-if="teamFailed" class="mb-ctemp__state" role="alert">
        <p>{{ teamFailed }}</p>
        <MercbotPill @click="loadTeam(teamId)">Try again</MercbotPill>
      </div>
      <div v-else-if="!team" class="mb-ctemp__loading" aria-busy="true" aria-label="Loading the set">
        <v-skeleton-loader v-for="row in 3" :key="row" type="list-item-avatar-two-line" />
      </div>
      <template v-else>
        <h3 class="mb-team__name">{{ team.name }}</h3>
        <p class="mb-team__intro">{{ team.description }}</p>
        <ul class="mb-team__bots" :aria-label="`${team.name}'s bots`">
          <li v-for="bot in team.bots" :key="bot.slug" class="mb-team__bot" :class="{ 'mb-team__bot--in': bot.inHome }">
            <label class="mb-team__pick">
              <v-checkbox-btn
                :model-value="!bot.inHome && !unticked.has(bot.slug)"
                :disabled="bot.inHome || busy"
                :aria-label="bot.inHome ? `${bot.name}, ${bot.archivedInHome ? 'archived' : 'already'} in this home` : `Add ${bot.name}`"
                color="secondary"
                density="compact"
                class="mb-pick__box"
                @update:model-value="tick(bot.slug)"
              />
              <MercbotAvatar :bot="{ id: `team-${bot.slug}`, name: bot.name, color: bot.color, shape: bot.shape }" :size="40" still />
              <span class="mb-team__text">
                <span class="mb-team__head">
                  <strong>{{ bot.name }}</strong>
                  <MercbotTemplateTag :bot="tagOf(bot)" :tooltip="false" />
                  <!-- One that's archived (D-108) is still in the home: unarchiving it brings it back. -->
                  <span v-if="bot.inHome" class="mb-team__in">{{ bot.archivedInHome ? "Archived in this home" : "Already in this home" }}</span>
                </span>
                <span class="mb-team__line">{{ bot.description }}</span>
              </span>
            </label>
            <label v-if="appOf(apps, bot) && !bot.inHome && !unticked.has(bot.slug)" class="mb-team__app">
              <v-checkbox-btn :model-value="!withoutApp.has(bot.slug)" :disabled="busy" color="secondary" density="compact" class="mb-pick__box" @update:model-value="tickApp(bot.slug)" />
              <span>Also set up its {{ appOf(apps, bot).name }} app, ready to use</span>
            </label>
            <v-alert v-else-if="appsProblem && bot.appTemplate && !bot.inHome && !unticked.has(bot.slug)" type="error" variant="tonal" density="compact">
              {{ appsProblem }}
              <template #append><v-btn variant="text" size="small" @click="loadApps">Try again</v-btn></template>
            </v-alert>
          </li>
        </ul>
        <p class="mb-ctemp__note">
          They join your home, under Bots. None does any work until you message it.
        </p>
      </template>
    </template>
  </div>
  <p v-if="error" class="mb-ctemp__error" role="alert">{{ error }}</p>
  <div class="mb-ctemp__foot">
    <MercbotPill :disabled="busy" @click="back">Back</MercbotPill>
    <MercbotPill v-if="teamId" v-pending="busy" tone="dark" :disabled="!adding.length" @click="add">
      {{ addLabel(adding.length, busy) }}
    </MercbotPill>
  </div>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped>
.mb-team__intro {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-team__describe {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin: 0 0 16px;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: rgb(var(--v-theme-link));
  cursor: pointer;
}

.mb-team__describe:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-team__group + .mb-team__group {
  margin-top: 20px;
}

.mb-team__group-name {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-team__name {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: 600;
}

.mb-team__list,
.mb-team__bots {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-team__choice,
.mb-team__bot {
  padding: 10px 12px;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
}

.mb-team__choice {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  background: transparent;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.mb-team__choice:hover,
.mb-team__choice:focus-visible {
  background: rgb(var(--v-theme-surface-container-low));
}

.mb-team__choice:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-team__pick {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  cursor: pointer;
}

.mb-pick__box {
  flex: none;
}

.mb-team__bot--in .mb-team__pick {
  cursor: default;
}

.mb-team__bot--in .mb-face,
.mb-team__bot--in .mb-team__line {
  opacity: 0.6;
}

.mb-team__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-size: 13px;
  line-height: 18px;
}

.mb-team__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.mb-team__line {
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-team__in {
  padding: 0 8px;
  border-radius: 9px;
  background: rgb(var(--v-theme-surface-container-high));
  font-size: 11px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-team__faces {
  display: flex;
  flex-wrap: nowrap;
  overflow: hidden;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
}

.mb-team__count {
  margin-left: 4px;
  white-space: nowrap;
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-team__app {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  margin: 2px 0 0 25px;
  font-size: 13px;
  line-height: 18px;
  cursor: pointer;
}
</style>
