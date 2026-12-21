<script setup>
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import TemplateAvatar from "../templates/TemplateAvatar.vue";
import TemplateBrowser from "../templates/TemplateBrowser.vue";
import TemplateContents from "../templates/TemplateContents.vue";
import TemplateTested from "../templates/TemplateTested.vue";
import { templatesApi } from "../templates/templatesApi.js";
import { appsApi } from "../apps/appsApi.js";
import MercbotAvatar from "./MercbotAvatar.vue";
import MercbotDescribeBox from "./MercbotDescribeBox.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotPlanReview from "./MercbotPlanReview.vue";
import MercbotTeamScreen from "./MercbotTeamScreen.vue";
import MercbotTemplateTag from "./MercbotTemplateTag.vue";
import { BOT_COLOURS, BOT_PALETTE } from "@/theme/palettes.js";
import { isBlack } from "./accent.js";
import { SHAPES, SPECIAL_SHAPE } from "./avatarShapes.js";
import { botsApi } from "./botsApi.js";
import { saidByServer } from "./accountApi.js";
import { appOf } from "./teamChoice.js";
import { useBotPlan } from "./useBotPlan.js";
import { useReturnFocus } from "./useReturnFocus.js";
import { usePhone } from "./usePhone.js";

// Add bots (D-109), which was New bot (D-98, amended 20 November): it opens on Describe what you need, and two ways to
// choose yourself, One bot and A ready-made set. Describing asks Mercbot for a plan (useBotPlan.js), shown on Suggested
// bots (MercbotPlanReview.vue) before anything is added: library bots, the home's templates and new ones written for it,
// made together by Add N bots. One bot is what it will do: Mercbot's all-round General helper, one of the home's own
// templates (listed first) or one of Mercbot's library (search, an area menu and passed checks' badges); when nothing
// fits, Describe the bot you need takes the search's words to the Describe box. A template chosen is shown whole before
// Next. Then its name, cloud and colour, and Create bot: the shell creates it (useNewBot.js) and opens its chat. A template a
// link opens (?template=) starts on it chosen, and a name typed in New chat on One bot; a bot a person shared keeps its
// own name and look, so it's added from there. A ready-made set adds a few bots at once (D-105: MercbotTeamScreen.vue);
// the welcome chat opens there. On a phone it fills the screen. A template chosen shows its shape while it loads; one that
// didn't load says why in place (a link whose bot is gone, else the server's words or Mercbot's) with Try again, as do the
// home's own templates on One bot, and the home's apps when a library template works with one, where its offer would be.
// While Mercbot plans, a click outside can't close it; while a bot is made, Create says it's unavailable but keeps the
// keyboard's focus.
const props = defineProps({
  busy: { type: Boolean, default: false },
  error: { type: String, default: "" },
  // The home's bots, so a new one starts in a colour and cloud nobody has yet (D-44).
  bots: { type: Array, default: () => [] },
  // The template a link opened New bot with: one of Mercbot's library, or a bot a person shared.
  templateSlug: { type: String, default: "" },
  // The screen it opens on: "start", or "teams" (D-105, D-109) from the welcome chat.
  screen: { type: String, default: "start" }
});
const open = defineModel({ type: Boolean, default: false });
useReturnFocus(open);
const emit = defineEmits(["create", "addTeam", "addBots"]);

const phone = usePhone();
// start (Describe, and the two ways), plan (Suggested bots), pick (One bot), preview (a template chosen), look (name,
// cloud and colour) or team (A ready-made set).
const step = ref("start");
// The team on the team screen, "" for the list of teams.
const team = ref("");
const teamScreen = ref(null);
const home = ref(null);
// The template chosen: as the browser gave it ({ library }, { home }), { link } from a link, { general } or { draft }.
const chosen = shallowRef(null);
const detail = ref(null);
// Why the template chosen didn't load, and whether Try again can help (a link whose bot is gone can't).
const loadProblem = ref("");
const loadAgain = ref(false);
// Why the home's own templates didn't load, said on One bot with Try again.
const homeProblem = ref("");
const appChoice = ref(null);
// Why the home's apps couldn't be read for the template chosen, said where its app's offer would be, with Try again.
const appProblem = ref("");
const withApp = ref(true);
const browser = ref(null);
// Describe what you need: the words, and the plan they bring.
const words = ref("");
const describeBox = ref(null);
const planner = useBotPlan();
const hasBots = computed(() => props.bots.some((bot) => !bot.isMain));

const name = ref("");
const shape = ref(SHAPES[0].id);
const color = ref(BOT_PALETTE[0].color);
const nameInput = ref(null);
const special = computed(() => shape.value === SPECIAL_SHAPE.id);
const shownColor = computed(() => (special.value ? SPECIAL_SHAPE.color : color.value));
const canCreate = computed(() => Boolean(name.value.trim()) && !props.busy);
const preview = computed(() => ({ id: "new", name: name.value || "New bot", shape: shape.value, color: shownColor.value }));
const pickAny = (list) => list[Math.floor(Math.random() * list.length)];
// A random choice, from those not taken yet while any are left.
function pickFresh(list, taken) {
  const fresh = list.filter((entry) => !taken.has(entry));
  return pickAny(fresh.length ? fresh : list);
}
// Every cloud, Mercbot's own last, ten to a row (D-44).
const rows = Array.from({ length: Math.ceil((SHAPES.length + 1) / 10) }, (_, index) => [...SHAPES, SPECIAL_SHAPE].slice(index * 10, index * 10 + 10));
const colourRows = [BOT_PALETTE.slice(0, 6), BOT_PALETTE.slice(6)];
// A ready-made set's card: three faces, each its own cloud and colour.
const TEAM_FACES = [1, 2, 3].map((index) => ({ id: `way-team-${index}`, name: "A set's bot", shape: SHAPES[index].id, color: BOT_PALETTE[index * 2].color }));

// A template of Mercbot's library is the team's; one a link opens that isn't is a bot a person shared.
const library = computed(() => Boolean(detail.value?.team));
const shared = computed(() => Boolean(chosen.value?.link) && Boolean(detail.value) && !library.value);
const chosenTag = computed(() => detail.value && { template: { tag: detail.value.tag, source: chosen.value?.home ? "home" : "library", description: detail.value.description } });
const homeTags = computed(() => (home.value || []).map((template) => template.tag));
const title = computed(() => ({
  start: "Add bots",
  plan: "Suggested bots",
  pick: "One bot",
  preview: "One bot",
  look: "Name your bot",
  team: "A ready-made set"
})[step.value]);

watch(open, (value) => {
  if (!value) return;
  const bots = props.bots;
  step.value = "start";
  chosen.value = null;
  detail.value = null;
  home.value = null;
  words.value = "";
  planner.reset();
  name.value = "";
  shape.value = pickFresh(SHAPES.map((entry) => entry.id), new Set(bots.map((bot) => bot.shape)));
  color.value = pickFresh(BOT_PALETTE.map((entry) => entry.color), new Set(bots.map((bot) => (isBlack(bot.color) ? BOT_COLOURS.Black : String(bot.color).toUpperCase()))));
  loadHome();
  team.value = "";
  if (props.screen === "teams") return toTeams();
  if (props.templateSlug) return choose({ link: props.templateSlug });
}, { immediate: true });

/** The home's own templates, for One bot; one that didn't load leaves Mercbot's library to choose from. */
async function loadHome() {
  homeProblem.value = "";
  try {
    home.value = (await botsApi.homeTemplates()).templates;
  } catch (error) {
    home.value = [];
    homeProblem.value = saidByServer(error, "Your home's templates didn't load.");
  }
}

async function choose(choice) {
  chosen.value = choice;
  detail.value = null;
  appChoice.value = null;
  appProblem.value = "";
  loadProblem.value = "";
  if (choice.general) return toLook();
  step.value = "preview";
  try {
    const read = choice.home ? await botsApi.homeTemplate(choice.home) : await templatesApi.template(choice.library || choice.link);
    if (chosen.value !== choice) return;
    detail.value = read;
  } catch (error) {
    if (chosen.value !== choice) return;
    const gone = Boolean(choice.link) && error?.status === 404;
    loadAgain.value = !gone;
    loadProblem.value = gone
      ? "There's no bot at that link. It may have been removed."
      : saidByServer(error, choice.link ? "That bot couldn't be loaded." : "That template couldn't be loaded.");
    return;
  }
  if (detail.value.appTemplate) await loadApp(choice);
}

/** The app the template chosen works with, offered beside it; the home's apps that couldn't be read say why there. */
async function loadApp(choice) {
  appProblem.value = "";
  try {
    const { templates = [], canManage } = await appsApi.templates();
    // Not an app the home has already (appOf): it's there to use with the bot.
    const app = appOf(new Map(templates.map((entry) => [entry.key, entry])), detail.value);
    if (app && chosen.value === choice) appChoice.value = { ...app, canManage: Boolean(canManage) };
  } catch (error) {
    if (chosen.value === choice) appProblem.value = saidByServer(error, "The app it works with couldn't be checked.");
  }
}

// Names to suggest when the bot brings none, as the welcome offers them (onboarding.js's NAME_IDEAS).
const NAME_IDEAS = ["Juno", "Milo", "Iris", "Otto", "Nova", "Remy", "Ada", "Tansy", "Wren", "Theo"];

// Next: a template of Mercbot's library brings its own name and look, which can be changed; any other bot gets a name no
// bot of the home has yet. The name is selected, so typing replaces it.
function toLook() {
  if (detail.value && !chosen.value?.home && !name.value.trim()) {
    name.value = detail.value.name;
    if (detail.value.shape) shape.value = detail.value.shape;
    if (detail.value.color) color.value = detail.value.color;
  }
  if (!name.value.trim()) {
    const taken = new Set(props.bots.map((bot) => String(bot.name || "").toLowerCase()));
    name.value = NAME_IDEAS.find((idea) => !taken.has(idea.toLowerCase())) || "";
  }
  step.value = "look";
  nextTick(() => {
    if (!nameInput.value) return;
    nameInput.value.focus();
    nameInput.value.select();
  });
}

/** Suggest bots: a plan for the words, shown on Suggested bots, or its question above the box to answer first. */
async function suggest(text) {
  const plan = await planner.suggest(text);
  if (plan && !plan.question) step.value = "plan";
  else if (plan) nextTick(() => describeBox.value?.focus());
}

/** Describe the bot you need, or your team: back to the Describe box, with One bot's search words in it. */
async function toDescribe() {
  const searched = step.value === "pick" ? browser.value?.searchWords() || "" : "";
  if (searched) words.value = searched;
  toStart();
  await nextTick();
  describeBox.value?.focus();
}

/** A ready-made set: the list of teams, or the one chosen. */
function toTeams() {
  step.value = "team";
}

/** The two ways to choose. */
function toStart() {
  step.value = "start";
  team.value = "";
}

/** One bot: the templates, the search first. */
async function toPicker() {
  step.value = "pick";
  await nextTick();
  browser.value?.focusSearch();
}

function back() {
  if (props.busy) return;
  if (step.value === "team") teamScreen.value?.back();
  else if (step.value === "pick" || step.value === "plan") toStart();
  else if (step.value === "look" && !chosen.value?.general) step.value = "preview";
  else toPicker();
}

function pickColour(value) {
  color.value = value;
  if (special.value) shape.value = SHAPES[0].id;
}

/** What Create asks the shell to make: the look and the template chosen (none for the General helper). */
function create() {
  if (props.busy) return;
  if (shared.value) {
    emit("create", { name: detail.value.name, link: props.templateSlug });
    return;
  }
  if (!canCreate.value) return;
  const template = chosen.value?.home ? { home: chosen.value.home } : library.value ? { library: detail.value.slug } : null;
  const app = library.value && appChoice.value?.canManage && withApp.value ? appChoice.value : null;
  emit("create", { name: name.value.trim(), shape: shape.value, color: shownColor.value, ...(template ? { template } : {}), ...(app ? { app } : {}) });
}

// Closing loses a plan being asked for, or a bot being made: neither closes it.
const holding = computed(() => props.busy || planner.asking.value);
function close() {
  if (!holding.value) open.value = false;
}

function onKeydown(event) {
  if (event.key !== "Escape" || step.value === "start") return;
  event.preventDefault();
  event.stopPropagation();
  back();
}
</script>

<template>
  <v-dialog :model-value="open" width="auto" :fullscreen="phone" :persistent="holding || step === 'plan'" aria-label="Add bots" @update:model-value="close">
    <div class="mb-ctemp" :class="{ 'mb-ctemp--phone': phone }" @keydown="onKeydown">
      <div class="mb-ctemp__head">
        <button v-if="phone" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="holding" @click="close">
          <v-icon icon="$close" size="18" />
        </button>
        <h2 class="mb-ctemp__title">{{ title }}</h2>
        <button v-if="!phone" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="holding" @click="close">
          <v-icon icon="$close" size="14" />
        </button>
      </div>

      <div class="mb-ctemp__body">
        <div v-show="step === 'start'" class="mb-ctemp__step" :inert="step !== 'start'">
          <div class="mb-ctemp__scroll">
            <MercbotDescribeBox
              ref="describeBox"
              v-model="words"
              :more="hasBots"
              :busy="planner.asking.value"
              :question="planner.question.value"
              :failure="step === 'start' ? planner.failure.value : ''"
              @suggest="suggest"
            />
            <p class="mb-newbot__or"><span>or choose yourself</span></p>
            <div class="mb-newbot__ways">
              <button type="button" class="mb-newbot__way" @click="toPicker">
                <MercbotAvatar :bot="{ id: 'way-one', name: 'One bot', shape: shape, color: shownColor }" :size="40" still />
                <strong>One bot</strong>
                <span>Pick one of Mercbot's templates, or an all-round helper</span>
              </button>
              <button type="button" class="mb-newbot__way" @click="toTeams">
                <span class="mb-newbot__way-faces" aria-hidden="true">
                  <MercbotAvatar v-for="face in TEAM_FACES" :key="face.id" :bot="face" :size="28" still />
                </span>
                <strong>A ready-made set</strong>
                <span>A salon, a shop, a busy household…: a few bots that work well together</span>
              </button>
            </div>
          </div>
        </div>

        <div v-show="step === 'pick'" class="mb-ctemp__step mb-ctemp__picker" :inert="step !== 'pick'">
          <button type="button" class="mb-ctemp__step-link mb-newbot__back" @click="toStart"><v-icon icon="$chevronLeft" size="16" /> Add bots</button>
          <p class="mb-newbot__question">What will it do?</p>
          <v-alert v-if="homeProblem" type="error" variant="tonal" density="compact" class="mb-newbot__home-problem">
            {{ homeProblem }}
            <template #append><v-btn variant="text" size="small" @click="loadHome">Try again</v-btn></template>
          </v-alert>
          <TemplateBrowser ref="browser" picking :home="home || []" class="mb-ctemp__browser" @pick="choose">
            <template #lead>
              <button type="button" class="mb-newbot__lead" data-template-entry @click="choose({ general: true })">
                <MercbotAvatar :bot="{ id: 'general', name: 'General helper', shape: SHAPES[0].id, color: shownColor }" :size="40" still />
                <span class="mb-newbot__lead-text">
                  <strong>General helper</strong>
                  <span>An all-round helper for whatever you ask: it asks what you need and grows from there.</span>
                </span>
                <v-icon icon="$chevronRight" size="18" />
              </button>
            </template>
          </TemplateBrowser>
          <div class="mb-ctemp__foot mb-ctemp__picker-foot">
            <span class="mb-ctemp__hint">Nothing fits?</span>
            <MercbotPill @click="toDescribe"><v-icon icon="$editSquare" size="16" /> Describe the bot you need</MercbotPill>
          </div>
        </div>

        <Transition name="mb-ctemp-step">
          <div v-if="step === 'plan'" class="mb-ctemp__step">
            <MercbotPlanReview :planner="planner" :busy="busy" :error="error" :home-tags="homeTags" @add="emit('addBots', $event)" @back="toStart" />
          </div>
        </Transition>

        <Transition name="mb-ctemp-step">
          <div v-if="step === 'preview'" class="mb-ctemp__step">
            <div class="mb-ctemp__scroll">
              <v-alert v-if="loadProblem" type="error" variant="tonal" density="compact" class="mb-newbot__load-problem">
                {{ loadProblem }}
                <template v-if="loadAgain" #append><v-btn variant="text" size="small" @click="choose(chosen)">Try again</v-btn></template>
              </v-alert>
              <div v-else-if="!detail" class="mb-newbot__loading" aria-busy="true">
                <v-skeleton-loader type="list-item-avatar-two-line, paragraph, paragraph" aria-hidden="true" />
              </div>
              <template v-else-if="chosen.home">
                <div class="mb-ctemp__who">
                  <span class="mb-ctemp__home-face"><v-icon icon="$home" size="26" /></span>
                  <div class="mb-ctemp__who-text">
                    <h3 class="mb-ctemp__name">{{ detail.tag }} <MercbotTemplateTag :bot="chosenTag" size="medium" :tooltip="false" named /></h3>
                    <p class="mb-ctemp__by">Your home's template · {{ detail.usedBy === 1 ? "used by 1 bot" : `used by ${detail.usedBy} bots` }}</p>
                  </div>
                </div>
                <p class="mb-ctemp__description">{{ detail.description }}</p>
                <p class="mb-ctemp__label"><v-icon icon="$lock" size="13" /> Its instructions</p>
                <div class="mb-ctemp__text">{{ detail.instructions }}</div>
                <template v-if="detail.skills?.length">
                  <p class="mb-ctemp__label">Its skills</p>
                  <ul class="mb-ctemp__skills">
                    <li v-for="skill in detail.skills" :key="skill.name"><strong>{{ skill.name }}</strong> {{ skill.description }}</li>
                  </ul>
                </template>
              </template>
              <template v-else>
                <div class="mb-ctemp__who">
                  <TemplateAvatar :template="detail" :size="56" />
                  <div class="mb-ctemp__who-text">
                    <h3 class="mb-ctemp__name">{{ detail.name }} <MercbotTemplateTag v-if="detail.tag" :bot="chosenTag" size="medium" :tooltip="false" /></h3>
                    <p class="mb-ctemp__by">
                      {{ library ? `One of Mercbot's templates, by ${detail.creator}` : `Shared by ${detail.creator}, not by Mercbot` }}
                      <TemplateTested v-if="library && detail.tested" :template="detail" />
                    </p>
                  </div>
                </div>
                <p class="mb-ctemp__description">{{ detail.description }}</p>
                <p class="mb-ctemp__note">
                  It may act on your behalf with the apps you connect, and asks before sending anything. Here's everything it's told to do; read it before
                  adding it.
                </p>
                <TemplateContents :template="detail" all />
                <v-alert v-if="appProblem" type="error" variant="tonal" density="compact" class="mb-newbot__app">
                  {{ appProblem }}
                  <template #append><v-btn variant="text" size="small" @click="loadApp(chosen)">Try again</v-btn></template>
                </v-alert>
                <v-checkbox
                  v-else-if="appChoice?.canManage"
                  v-model="withApp"
                  class="mb-newbot__app mb-checkbox"
                  :label="`Also set up the ${appChoice.name} app it works with, ready to use`"
                  color="link"
                  density="compact"
                  hide-details
                />
                <p v-else-if="appChoice" class="mb-ctemp__note">It works with the ready-made app {{ appChoice.name }}, which an owner or admin of this home can add from BotApp Center → Get BotApps.</p>
              </template>
            </div>
            <p v-if="error && shared" class="mb-ctemp__error" role="alert">{{ error }}</p>
            <div class="mb-ctemp__foot">
              <MercbotPill :disabled="busy" @click="back">Back</MercbotPill>
              <MercbotPill v-if="shared" tone="dark" :aria-disabled="busy ? 'true' : undefined" @click="create">
                {{ busy ? "Adding…" : "Add bot" }}
              </MercbotPill>
              <MercbotPill v-else tone="dark" :disabled="!detail" @click="toLook">Next</MercbotPill>
            </div>
          </div>
        </Transition>

        <Transition name="mb-ctemp-step">
          <div v-if="step === 'team'" class="mb-ctemp__step">
            <MercbotTeamScreen ref="teamScreen" v-model:team="team" :busy="busy" :error="error" @add="emit('addTeam', $event)" @back="toStart" @describe="toDescribe" />
          </div>
        </Transition>

        <Transition name="mb-ctemp-step">
          <div v-if="step === 'look'" class="mb-ctemp__step">
            <div class="mb-ctemp__scroll mb-newbot__look">
              <p class="mb-newbot__chosen">
                <template v-if="chosen?.general">A <strong>General helper</strong>: it asks what you need</template>
                <template v-else>On <strong>{{ detail.tag }}</strong>{{ chosen?.home ? ", your home's template" : ", one of Mercbot's templates" }}</template>
              </p>
              <div class="mb-newbot__preview"><MercbotAvatar :bot="preview" :size="100" /></div>

              <v-text-field
                ref="nameInput"
                v-model="name"
                class="mb-newbot__name"
                aria-label="Bot name"
                placeholder="What should your bot be called?"
                maxlength="80"
                :readonly="busy"
                @keydown.enter.prevent="create"
                variant="outlined" density="comfortable" hide-details="auto"
              />

              <div class="mb-newbot__shapes" role="radiogroup" aria-label="Shape">
                <div v-for="(row, rowIndex) in rows" :key="rowIndex" class="mb-newbot__row mb-newbot__row--shapes">
                  <button
                    v-for="entry in row"
                    :key="entry.id"
                    type="button"
                    role="radio"
                    class="mb-newbot__shape"
                    :class="{ 'mb-newbot__shape--selected': shape === entry.id }"
                    :aria-checked="shape === entry.id"
                    :aria-label="entry.label"
                    :disabled="busy"
                    @click="shape = entry.id"
                  >
                    <MercbotAvatar :bot="{ id: `shape-${entry.id}`, name: entry.label, shape: entry.id, color: shownColor }" :size="32" still />
                  </button>
                </div>
              </div>

              <div class="mb-newbot__colours" role="radiogroup" aria-label="Colour">
                <div v-for="(row, rowIndex) in colourRows" :key="rowIndex" class="mb-newbot__row mb-newbot__row--colours">
                  <button
                    v-for="entry in row"
                    :key="entry.color"
                    type="button"
                    role="radio"
                    class="mb-newbot__colour"
                    :class="{ 'mb-newbot__colour--selected': !special && color === entry.color }"
                    :style="{ background: entry.color }"
                    :aria-checked="!special && color === entry.color"
                    :aria-label="entry.name"
                    :disabled="busy"
                    @click="pickColour(entry.color)"
                  />
                </div>
              </div>
            </div>
            <p v-if="error" class="mb-ctemp__error" role="alert">{{ error }}</p>
            <div class="mb-ctemp__foot">
              <MercbotPill :disabled="busy" @click="back">Back</MercbotPill>
              <MercbotPill tone="dark" :disabled="!name.trim()" :aria-disabled="busy ? 'true' : undefined" @click="create">
                {{ busy ? "Creating…" : "Create bot" }}
              </MercbotPill>
            </div>
          </div>
        </Transition>
      </div>
    </div>
  </v-dialog>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped src="./MercbotNewBotDialog.css"></style>
