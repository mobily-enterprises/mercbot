import { computed, reactive, ref } from "vue";
import { DEFAULT_TONE, HOME_TONE, TONES as LEVELS, TONE_LABELS } from "@local/homes/tones";
import { saidByServer } from "./accountApi.js";
import { httpClient as client } from "./httpClient.js";
import { currentHome, homeRoutes } from "./homeApi.js";

// A home's tone: how its bots talk, from Serious to Very playful, Neutral unless the home's owners choose another; each
// bot follows it unless an owner gives that bot its own. Settings → General's Home tone (MercbotHomeTone.vue) and a bot's
// card (MercbotBotTone.vue) change them; the bots' next replies take them. Chats inside apps never go past Neutral.

// What each level means, said under its name.
const HINTS = Object.freeze({
  serious: "Clearly no jokes.",
  balanced: "Serious without scolding.",
  neutral: "Neither serious nor silly, fine with both.",
  playful: "The occasional joke, emojis welcome.",
  very_playful: "Silly, but not in every reply."
});

/** The five levels (the server's own list, `@local/homes/tones`), least playful first, each named and with what it means. */
export const TONES = Object.freeze(LEVELS.map((value) => Object.freeze({ value, label: TONE_LABELS[value], hint: HINTS[value] })));

/** The level a home has until an owner chooses another; what a bot's choice says to follow the home's. */
export { DEFAULT_TONE, HOME_TONE };

/** What the tone never reaches, said wherever it is chosen. */
export const TONE_NOTE = "Chats inside apps stay calm: never more playful than Neutral.";

/** A level's name ("Slightly playful"); an unknown one is the default's. */
export const toneLabel = (value) => (TONES.find((tone) => tone.value === value) || TONES.find((tone) => tone.value === DEFAULT_TONE)).label;

const { request, patch } = homeRoutes(client);

export const homeToneApi = {
  // { tone, canChange }: canChange only for the home's owners.
  read: () => request("/home-tone"),
  // { tone }, as kept; the server refuses anyone but an owner (homes_tone_forbidden) and an unknown level (homes_tone_invalid).
  change: (tone) => patch("/home-tone", { tone })
};

// readable-check: allow module-state - shared resource: Settings and every bot's card on the page show the one home's tone
const known = reactive({ home: "", tone: "", canChange: false });
// readable-check: allow module-state - shared resource: Settings and the bots' cards share the one read in flight
let reading = null;

/**
 * The home's tone as last read or kept, while the page is in that home. A read on its way is shared only within its
 * home: one asked in another home reads that home's.
 */
function readHomeTone() {
  const home = currentHome();
  if (reading?.home === home) return reading.answer;
  const read = { home, answer: null };
  read.answer = homeToneApi.read()
    .then((answer) => {
      if (home === currentHome()) Object.assign(known, { home, tone: answer.tone || DEFAULT_TONE, canChange: Boolean(answer.canChange) });
      return answer;
    })
    .finally(() => {
      if (reading === read) reading = null;
    });
  reading = read;
  return read.answer;
}

/**
 * The home's tone, shared by everything on the page that shows it: `tone` ("" until read), whether this person may change
 * it (an owner), and `choose`, which keeps another level once at a time (a choice while one saves sends nothing),
 * `refusal` then holding the server's words for one it refused.
 */
export function useHomeTone() {
  const here = computed(() => known.home === currentHome());
  const tone = computed(() => (here.value ? known.tone : ""));
  const canChange = computed(() => here.value && known.canChange);
  const loadProblem = ref("");
  const saving = ref("");
  const refusal = ref("");

  async function load() {
    loadProblem.value = "";
    try {
      await readHomeTone();
    } catch (error) {
      loadProblem.value = saidByServer(error, "The home's tone couldn't be read.");
    }
  }

  /** Keeps `value` as the home's tone: true once kept, false when nothing was sent or the server refused it. */
  async function choose(value) {
    if (saving.value || !canChange.value || value === tone.value) return false;
    saving.value = value;
    refusal.value = "";
    try {
      const answer = await homeToneApi.change(value);
      known.tone = answer.tone || value;
      return true;
    } catch (error) {
      refusal.value = saidByServer(error, "The tone couldn't be changed. Try again.");
      return false;
    } finally {
      saving.value = "";
    }
  }

  return { tone, canChange, loadProblem, saving, refusal, load, choose };
}
