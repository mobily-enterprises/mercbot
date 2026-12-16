import { computed, ref, watch } from "vue";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";

/** Where a note was learned, under it: the chat's name, or "a chat" for one with none (a person's own chat with the bot). */
export const learnedLine = (note) => (note.learnedIn?.name ? `Learned in ${note.learnedIn.name}` : "Learned in a chat");

/**
 * A bot card's notes (D-305): what the bot noted while it worked, in the chats the person can open, newest first. Read
 * on the Details tab, and again when the bot changes; its maker and the home's owners and admins remove one (after a
 * question, the section's). A read that failed says so in place (`problem`), in the server's words when it refused; a
 * removal that failed goes through onFailure.
 * @param {{
 *   bot: () => import("../../types.js").Bot,
 *   tab: import("vue").ComputedRef<string>,
 *   onFailure: (error: unknown) => void
 * }} options
 */
export function useBotNotes({ bot, tab, onFailure }) {
  const noted = ref(null);
  const problem = ref("");
  const removing = ref(null);
  const notes = computed(() => noted.value?.notes || []);
  const canRemove = computed(() => Boolean(noted.value?.canRemove));

  async function load() {
    const botId = bot().id;
    problem.value = "";
    try {
      const list = await botsApi.botNotes(botId);
      if (bot().id === botId) noted.value = list;
    } catch (error) {
      if (bot().id === botId) problem.value = saidByServer(error, `${bot().name}'s notes couldn't be loaded.`);
    }
  }

  async function confirmRemove() {
    const note = removing.value;
    if (!note) return;
    const botId = bot().id;
    const dropped = () => {
      if (bot().id === botId && noted.value) noted.value = { ...noted.value, notes: noted.value.notes.filter((each) => each.id !== note.id) };
    };
    try {
      await botsApi.removeBotNote(botId, note.id);
      dropped();
    } catch (error) {
      // Removed meanwhile (the bot forgot it, or someone else removed it): it's gone either way.
      if (error?.status === 404) dropped();
      else onFailure(error);
    }
    removing.value = null;
  }

  let notedFor = null;
  watch([() => bot().id, tab], () => {
    if (bot().id !== notedFor) {
      noted.value = null;
      problem.value = "";
      removing.value = null;
    }
    notedFor = bot().id;
    if (tab.value === "details") load();
  }, { immediate: true });

  return { noted, problem, notes, canRemove, removing, load, confirmRemove };
}
