import { computed, nextTick, ref, watch } from "vue";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";

/**
 * A bot card's Instructions (D-98), its template and its additions. Read on the Details tab, and read again there when
 * the open chat's news says Mercbot's own line came (an approved card may have changed its additions: chatView.js
 * detailsNews), unless they're being edited. A first read that fails is said in place (`instructionsProblem`: the server's
 * words when it refused, else that the bot's instructions didn't load), with Try again (`loadInstructions`); a later
 * read that fails leaves them as shown and tells the page (onFailure).
 * Its maker and the home's owners and admins edit the additions in place: Save writes them, Cancel puts them back, and a
 * refusal (too long, not allowed) shows under the box in the server's words. Escape in the box closes it when nothing
 * changed, and asks first when something was typed (`askingDiscard`: Keep editing or Discard). The template is read-only here.
 * @param {{
 *   bot: () => import("../../types.js").Bot,
 *   tab: import("vue").ComputedRef<string>,
 *   activity: () => string | null,
 *   onSaved: (bot: import("../../types.js").Bot) => void,
 *   onFailure: (error: unknown) => void
 * }} options `activity` is the open chat's news (detailsNews), or nothing beside another chat
 */
export function useBotInstructions({ bot, tab, activity, onSaved, onFailure }) {
  const instructions = ref(null);
  const editingAdditions = ref(false);
  const additionsDraft = ref("");
  const savingAdditions = ref(false);
  const additionsProblem = ref("");
  const instructionsProblem = ref("");
  const additionsBox = ref(null);
  // Escape pressed over changed additions: the card asks Keep editing or Discard before anything is lost.
  const askingDiscard = ref(false);
  const additionsChanged = computed(() => instructions.value && additionsDraft.value.trim() !== instructions.value.additions);

  async function loadInstructions() {
    if (editingAdditions.value) return;
    const botId = bot().id;
    instructionsProblem.value = "";
    try {
      const read = await botsApi.instructions(botId);
      if (bot().id === botId && !editingAdditions.value) instructions.value = read;
    } catch (error) {
      if (bot().id !== botId) return;
      if (instructions.value) onFailure(error);
      else instructionsProblem.value = saidByServer(error, `${bot().name || "This bot"}'s instructions didn't load.`);
    }
  }

  async function editAdditions() {
    if (!instructions.value?.canChange) return;
    additionsDraft.value = instructions.value.additions;
    additionsProblem.value = "";
    editingAdditions.value = true;
    await nextTick();
    additionsBox.value?.focus();
  }

  function cancelAdditions() {
    editingAdditions.value = false;
    askingDiscard.value = false;
    additionsProblem.value = "";
  }

  /** Escape in the box: closed at once when nothing changed, else asked first. */
  function escapeAdditions() {
    if (savingAdditions.value) return;
    if (additionsChanged.value) askingDiscard.value = true;
    else cancelAdditions();
  }

  /** Back to the box, the text as it was. */
  async function keepEditing() {
    askingDiscard.value = false;
    await nextTick();
    additionsBox.value?.focus();
  }

  async function saveAdditions() {
    if (savingAdditions.value) return;
    const botId = bot().id;
    savingAdditions.value = true;
    additionsProblem.value = "";
    let changed;
    try {
      ({ bot: changed } = await botsApi.update(botId, { additions: additionsDraft.value }));
    } catch (error) {
      additionsProblem.value = saidByServer(error, "That didn't save. Try again.");
      savingAdditions.value = false;
      return;
    }
    // Kept: read back for the box's text. A read that fails then is a later read's failure (told to the page), never
    // "didn't save".
    let read = null;
    let readFailure = null;
    try {
      read = await botsApi.instructions(botId);
    } catch (error) {
      readFailure = error;
    }
    // Switched to another bot meanwhile: its card keeps its own; the bot saved is still told of.
    if (bot().id === botId) {
      if (read) instructions.value = read;
      editingAdditions.value = false;
      if (readFailure) onFailure(readFailure);
    }
    onSaved(changed);
    savingAdditions.value = false;
  }

  let instructionsFor = null;
  watch([() => bot().id, activity, tab], () => {
    if (bot().id !== instructionsFor) {
      instructions.value = null;
      editingAdditions.value = false;
      askingDiscard.value = false;
      additionsProblem.value = "";
      instructionsProblem.value = "";
    }
    instructionsFor = bot().id;
    if (tab.value === "details") loadInstructions();
  }, { immediate: true });

  return {
    instructions,
    instructionsProblem,
    loadInstructions,
    editingAdditions,
    additionsDraft,
    savingAdditions,
    additionsProblem,
    additionsBox,
    additionsChanged,
    editAdditions,
    cancelAdditions,
    saveAdditions,
    askingDiscard,
    escapeAdditions,
    keepEditing
  };
}
