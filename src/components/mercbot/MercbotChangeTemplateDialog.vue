<script setup>
import { computed, inject, nextTick, ref, shallowRef, watch } from "vue";
import { vPending } from "@jskit-ai/shell-web/client/directives/vPending";
import TemplateAvatar from "../templates/TemplateAvatar.vue";
import TemplateBrowser from "../templates/TemplateBrowser.vue";
import TemplateTested from "../templates/TemplateTested.vue";
import { templatesApi } from "../templates/templatesApi.js";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotTemplateDraft from "./MercbotTemplateDraft.vue";
import MercbotTemplateTag from "./MercbotTemplateTag.vue";
import { botsApi } from "./botsApi.js";
import { saidByServer } from "./accountApi.js";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST } from "./chatCardHost.js";
import { usePhone } from "./usePhone.js";

// Change template (D-98): the picker (the home's own templates first, then Mercbot's library, as New bot shows them),
// then a confirm showing the chosen template's instructions and skills in full and the bot's additions, which it keeps
// under the new template. Change template points the bot at it; the bot then says so and greets with the new template's
// greeting, which asks nothing (D-203), in the person's chat with it. Escape on the confirm goes back to the picker. At the picker's foot, Make a new template
// drafts one from a sentence, and Start from this bot drafts one from the bot itself (amended 20 November), on the draft
// screen: Save and use makes it a template of the home's and points the bot at it, in one go. It's on the shared dialog
// frame (MercbotDialogFrame.vue), which gives focus back as it closes and fills the screen on a phone; in amazing mode
// it comes up in the chat as a card (plan item 35), its steps sliding over its picker there too.
const props = defineProps({
  bot: { type: Object, required: true },
  // The bot's additions, which stay.
  additions: { type: String, default: "" }
});
const open = defineModel({ type: Boolean, default: false });
const emit = defineEmits(["changed"]);

const phone = usePhone();
const home = ref(null);
// The home's own templates couldn't be read: the picker says so and why (the shared rule), with Try again, above the
// library it still shows.
const homeFailed = ref("");
// The choice as the browser gave it, kept as is (not made reactive), so a reply is matched to the choice it answers.
const chosen = shallowRef(null);
const detail = ref(null);
// Why the chosen template couldn't be read (the shared rule), or "".
const loadFailed = ref("");
const busy = ref(false);
const problem = ref("");
const browser = ref(null);
const back = ref(null);
// Make a new template ("new") or Start from this bot ("from-bot"), on the draft screen; a save's refused problems.
const drafting = ref("");
const draftScreen = ref(null);
const saveProblems = ref([]);
// Leaving a draft not yet saved asks first: what to do once agreed.
const leaving = shallowRef(null);
const asking = computed({ get: () => Boolean(leaving.value), set: (value) => { if (!value) leaving.value = null; } });
const homeTags = computed(() => (home.value || []).map((template) => template.tag));

const library = computed(() => Boolean(chosen.value?.library));
// What the chosen template's tag looks like on a bot.
const chosenTag = computed(() => detail.value && { template: { tag: detail.value.tag, source: library.value ? "library" : "home", description: detail.value.description } });
const current = computed(() => {
  const now = props.bot.template;
  if (!now || !detail.value) return false;
  return now.source === (library.value ? "library" : "home") && now.tag === detail.value.tag;
});
// While a change is sent its button is pending (v-pending), never disabled for it; a second press sends nothing.
const canChange = computed(() => Boolean(detail.value) && !current.value);

watch(open, async (value) => {
  if (!value) return;
  chosen.value = null;
  detail.value = null;
  problem.value = "";
  drafting.value = "";
  loadHome();
  await nextTick();
  browser.value?.focusSearch();
}, { immediate: true });

async function loadHome() {
  home.value = null;
  homeFailed.value = "";
  try {
    home.value = (await botsApi.homeTemplates()).templates;
  } catch (error) {
    home.value = [];
    homeFailed.value = saidByServer(error, "Your home's templates couldn't load.");
  }
}

async function pick(choice) {
  chosen.value = choice;
  detail.value = null;
  loadFailed.value = "";
  problem.value = "";
  try {
    const read = choice.library ? await templatesApi.template(choice.library) : await botsApi.homeTemplate(choice.home);
    if (chosen.value === choice) detail.value = read;
  } catch (error) {
    if (chosen.value === choice) loadFailed.value = saidByServer(error, "That template couldn't be loaded.");
  }
  await nextTick();
  back.value?.focus();
}

function toPicker() {
  if (busy.value) return;
  if (drafting.value && draftScreen.value?.dirty && !leaving.value) {
    leaving.value = () => {
      drafting.value = "";
      toPicker();
    };
    return;
  }
  chosen.value = null;
  drafting.value = "";
  problem.value = "";
  nextTick(() => browser.value?.focusSearch());
}

function startDraft(purpose) {
  problem.value = "";
  saveProblems.value = [];
  drafting.value = purpose;
}

/** Save and use: the draft becomes a template of the home's and the bot's, in one call; its additions folded if ticked. */
async function saveDraft({ draft, foldAdditions }) {
  busy.value = true;
  problem.value = "";
  try {
    const { bot } = await botsApi.changeTemplate(props.bot.id, { draft, foldAdditions: drafting.value === "from-bot" && foldAdditions });
    emit("changed", bot);
    drafting.value = "";
    open.value = false;
  } catch (error) {
    saveProblems.value = error?.params?.problems || [];
    problem.value = saveProblems.value.length ? "Put the template's problems right, then save it again." : saidByServer(error, "That didn't work. Try again.");
  }
  busy.value = false;
}

async function change() {
  if (!canChange.value || busy.value) return;
  busy.value = true;
  problem.value = "";
  try {
    const { bot } = await botsApi.changeTemplate(props.bot.id, chosen.value);
    emit("changed", bot);
    open.value = false;
  } catch (error) {
    problem.value = saidByServer(error, "That didn't work. Try again.");
  }
  busy.value = false;
}

/**
 * The chat's place for cards (chatCardHost.js), there only in amazing mode. As a dialog (Classic), a click outside it
 * while a template is drafted leaves it open, as Classic's dialog always did (persistent while drafting): Vuetify says
 * so (`click:outside`) just before it asks the frame to close. Its Close still closes, asking first over a draft not
 * saved. As a card in the chat there's nothing outside to click.
 * @type {import("./chatCardHost.js").ChatCardHost}
 */
const cards = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
let clickedOutside = false;
// Noted only for the close Vuetify asks for in the same moment: one it holds back (while busy) leaves nothing noted.
function outsideClicked() {
  clickedOutside = true;
  queueMicrotask(() => { clickedOutside = false; });
}
const asDialog = computed(() => (cards.element.value ? {} : { "onClick:outside": outsideClicked }));

function close() {
  const outside = clickedOutside;
  clickedOutside = false;
  if (busy.value || (outside && drafting.value)) return;
  if (drafting.value && draftScreen.value?.dirty) leaving.value = () => { open.value = false; };
  else open.value = false;
}

function onKeydown(event) {
  if (event.key === "Escape" && (chosen.value || drafting.value)) {
    event.preventDefault();
    event.stopPropagation();
    toPicker();
  }
}
</script>

<template>
  <MercbotDialogFrame
    :open="open"
    :title="`Change ${bot.name}'s template`"
    :width="760"
    :frame="{ class: 'mb-ctemp-frame', onKeydown }"
    :persistent="busy"
    v-bind="asDialog"
    @close="close"
  >
    <!-- Classic's phone title bar: Change in reach above the long confirm (the dialog alone; a card has it at its foot). -->
    <template #head-actions><MercbotPill v-if="phone && chosen" v-pending="busy" tone="dark" :disabled="!canChange" @click="change">{{ busy ? "Changing…" : "Change" }}</MercbotPill></template>
    <div class="mb-ctemp__stage" :class="{ 'mb-ctemp__stage--phone': phone }">
      <div class="mb-ctemp__picker" :class="{ 'mb-ctemp__picker--behind': chosen || drafting }" :inert="Boolean(chosen || drafting)">
        <v-alert v-if="homeFailed" class="mb-ctemp__home-failed" type="error" variant="tonal" density="compact">
          {{ homeFailed }}
          <template #append><v-btn variant="text" size="small" @click="loadHome">Try again</v-btn></template>
        </v-alert>
        <TemplateBrowser ref="browser" class="mb-ctemp__browser" picking :home="home || []" @pick="pick" />
        <div class="mb-ctemp__foot mb-ctemp__picker-foot">
          <span class="mb-ctemp__hint">Nothing that fits?</span>
          <MercbotPill @click="startDraft('from-bot')"><v-icon icon="$forkRight" size="16" /> Start from this bot</MercbotPill>
          <MercbotPill @click="startDraft('new')"><v-icon icon="$editSquare" size="16" /> Make a new template</MercbotPill>
        </div>
      </div>
      <Transition name="mb-ctemp-step">
        <div v-if="drafting" class="mb-ctemp__step">
          <button type="button" class="mb-ctemp__step-link mb-ctemp__draft-back" :disabled="busy" @click="toPicker">
            <v-icon icon="$chevronLeft" size="16" /> All templates
          </button>
          <MercbotTemplateDraft
            ref="draftScreen"
            class="mb-ctemp__draft"
            :purpose="drafting"
            :bot="bot"
            :additions="additions"
            :home-tags="homeTags"
            save-label="Save and use"
            :saving="busy"
            :save-error="problem"
            :save-problems="saveProblems"
            @save="saveDraft"
          />
        </div>
      </Transition>
      <Transition name="mb-ctemp-step">
        <div v-if="chosen" class="mb-ctemp__step">
          <div class="mb-ctemp__scroll">
            <button ref="back" type="button" class="mb-ctemp__step-link" :disabled="busy" @click="toPicker">
              <v-icon icon="$chevronLeft" size="16" /> All templates
            </button>
            <div v-if="loadFailed" class="mb-ctemp__state" role="alert">
              <p>{{ loadFailed }}</p>
              <MercbotPill @click="pick(chosen)">Try again</MercbotPill>
            </div>
            <div v-else-if="!detail" class="mb-ctemp__loading" aria-busy="true" aria-label="Loading the template">
              <v-skeleton-loader type="list-item-avatar-two-line, paragraph" />
            </div>
            <template v-else>
              <div class="mb-ctemp__who">
                <TemplateAvatar v-if="library" :template="detail" :size="56" />
                <span v-else class="mb-ctemp__home-face"><v-icon icon="$home" size="26" /></span>
                <div class="mb-ctemp__who-text">
                  <h3 class="mb-ctemp__name">
                    {{ library ? detail.name : detail.tag }}
                    <MercbotTemplateTag :bot="chosenTag" size="medium" :tooltip="false" named />
                  </h3>
                  <p class="mb-ctemp__by">
                    {{ library ? `One of Mercbot's templates, by ${detail.creator}` : `Your home's template · ${detail.usedBy === 1 ? "used by 1 bot" : `used by ${detail.usedBy} bots`}` }}
                    <TemplateTested v-if="library && detail.team" :template="detail" />
                  </p>
                </div>
              </div>
              <p class="mb-ctemp__description">{{ detail.description }}</p>
              <p v-if="current" class="mb-ctemp__note mb-ctemp__note--now">This is {{ bot.name }}'s template now.</p>

              <p class="mb-ctemp__label"><v-icon icon="$lock" size="13" /> Its instructions</p>
              <div class="mb-ctemp__text">{{ detail.instructions }}</div>
              <template v-if="detail.skills?.length">
                <p class="mb-ctemp__label">Its skills</p>
                <ul class="mb-ctemp__skills">
                  <li v-for="skill in detail.skills" :key="skill.name"><strong>{{ skill.name }}</strong> {{ skill.description }}</li>
                </ul>
              </template>

              <p class="mb-ctemp__label">{{ bot.name }}'s additions stay</p>
              <div class="mb-ctemp__text" :class="{ 'mb-ctemp__text--none': !additions }">{{ additions || "Nothing added." }}</div>
              <p class="mb-ctemp__note">
                {{ additions ? `They now sit under ${detail.tag}, still for ${bot.name} alone, and you can change them in its Instructions.` : "" }}
                {{ bot.name }} keeps its name, look, chats and routines, and introduces itself with the new template in your chat with it.
              </p>
            </template>
          </div>
          <p v-if="problem" class="mb-ctemp__error" role="alert">{{ problem }}</p>
          <div class="mb-ctemp__foot">
            <MercbotPill :disabled="busy" @click="toPicker">Back</MercbotPill>
            <MercbotPill v-pending="busy" tone="dark" :disabled="!canChange" @click="change">
              {{ busy ? "Changing…" : "Change template" }}
            </MercbotPill>
          </div>
        </div>
      </Transition>
    </div>
    <MercbotConfirmDialog
      v-model="asking"
      title="Leave the new template?"
      text="It isn't saved yet: the draft is lost when you leave it."
      confirm-label="Leave"
      @confirm="leaving?.()"
    />
  </MercbotDialogFrame>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
