import { ref, watch } from "vue";
import { chatsApi } from "./chatsApi.js";

/** Whether the person can switch a routine: anyone can pause one that's on; only its maker resumes it (`canResume`). */
export const canSwitchRoutine = (routine) => Boolean(routine.enabled || routine.canResume);

/**
 * A routine's menu: Pause; Resume and Edit (through its chat) for its maker, `canResume`, as it runs as them and only they
 * change it (routineTools.js); and Delete, which is anyone's who can open its chat, after a confirmation.
 * @param {{ enabled: boolean, canResume?: boolean }} routine
 * @param {{ toggle: () => void, edit: () => void, remove: () => void }} actions
 */
export function routineMenuItems(routine, { toggle, edit, remove }) {
  const items = [];
  if (routine.enabled) items.push({ title: "Pause", icon: "$pause", run: toggle });
  else if (routine.canResume) items.push({ title: "Resume", icon: "$play", run: toggle });
  if (routine.canResume) items.push({ title: "Edit", icon: "$edit", run: edit });
  items.push({ divider: true }, { title: "Delete", icon: "$delete", danger: true, run: remove });
  return items;
}

/**
 * A bot card's routines (D-112: a routine belongs to a bot in a chat), with on/off switches. From a chat, this bot's
 * routines in that chat; beside another chat, its routines in every chat the person can open, each naming its chat. A click only
 * highlights a row; right-click, or its "…", offers what routineMenuItems allows. Edit goes through the routine's chat, so the
 * composer gets a request naming it. Routines are made, changed and run in chats, so they're read again when the open
 * chat's `news` changes (chatView.js detailsNews: Mercbot's own lines and routines' runs, never each message). A switch
 * says what it did in the snackbar (`onNotify`); a pause offers Undo to whoever may resume it (D-237).
 * @param {{
 *   bot: () => import("../../types.js").Bot,
 *   chat: () => import("../../types.js").Chat | null,
 *   tab: import("vue").ComputedRef<string>,
 *   news: () => string | null,
 *   onEdit: (routine: Record<string, any>) => void,
 *   onFailure: (error: unknown) => void,
 *   onNotify: (message: string, action?: { label: string, handler: () => void }) => void
 * }} options
 */
export function useBotRoutines({ bot, chat, tab, news, onEdit, onFailure, onNotify }) {
  const routines = ref([]);
  const routinesLoaded = ref(false);

  /** The bot's routines where the card is: in the open chat, or everywhere the person can open. */
  async function read() {
    const botId = String(bot().id);
    const chatId = chat()?.id ?? null;
    if (!chatId) return (await chatsApi.routinesOf(botId)).routines;
    return (await chatsApi.routinesIn(chatId, botId)).routines;
  }

  // Where the card is: its bot, and the open chat or none. An answer for where it was before a quick switch is dropped.
  const whereNow = () => `${bot().id}:${chat()?.id ?? ""}`;

  async function loadRoutines() {
    const where = whereNow();
    routinesLoaded.value = false;
    try {
      const listed = await read();
      if (where !== whereNow()) return;
      routines.value = listed;
    } catch (error) {
      if (where !== whereNow()) return;
      routines.value = [];
      onFailure(error);
    }
    routinesLoaded.value = true;
  }

  // The routines whose switch is being saved, by id: a switch pressed again meanwhile waits for the answer.
  const switchingRoutines = ref(new Set());
  const switching = (id, on) => {
    const next = new Set(switchingRoutines.value);
    if (on) next.add(id);
    else next.delete(id);
    switchingRoutines.value = next;
  };

  async function toggleRoutine(routine) {
    if (!canSwitchRoutine(routine) || switchingRoutines.value.has(routine.id)) return;
    switching(routine.id, true);
    const enabled = !routine.enabled;
    routines.value = routines.value.map((entry) => (entry.id === routine.id ? { ...entry, enabled } : entry));
    try {
      const { routine: changed } = await chatsApi.switchRoutine(routine.id, enabled);
      routines.value = routines.value.map((entry) => (entry.id === changed.id ? changed : entry));
      const name = `“${changed.name || routine.name}”`;
      if (enabled) onNotify(`Resumed ${name}`);
      else if (canSwitchRoutine({ ...changed, enabled: false })) {
        onNotify(`Paused ${name}`, { label: "Undo", handler: () => toggleRoutine(routines.value.find((entry) => entry.id === changed.id) || changed) });
      } else onNotify(`Paused ${name}`);
    } catch (error) {
      routines.value = routines.value.map((entry) => (entry.id === routine.id ? routine : entry));
      onFailure(error);
    } finally {
      switching(routine.id, false);
    }
  }

  const highlightedRoutineId = ref("");
  const routineMenu = ref({ open: false, target: [0, 0], items: [] });
  const pendingRoutineDelete = ref(null);

  /** Its menu, at the pointer for a right-click, under the row's "…" for a press of it. */
  function openRoutineMenu(event, routine) {
    highlightedRoutineId.value = routine.id;
    const box = event.type === "contextmenu" ? null : event.currentTarget.getBoundingClientRect();
    routineMenu.value = {
      open: true,
      target: box ? [box.left, box.bottom] : [event.clientX, event.clientY],
      items: routineMenuItems(routine, {
        toggle: () => toggleRoutine(routine),
        edit: () => onEdit(routine),
        remove: () => { pendingRoutineDelete.value = routine; }
      })
    };
  }

  async function deleteRoutine() {
    const routine = pendingRoutineDelete.value;
    pendingRoutineDelete.value = null;
    if (!routine) return;
    routines.value = routines.value.filter((entry) => entry.id !== routine.id);
    try {
      await chatsApi.removeRoutine(routine.id);
    } catch (error) {
      loadRoutines();
      onFailure(error);
    }
  }

  async function refreshRoutines() {
    const where = whereNow();
    try {
      const listed = await read();
      if (where === whereNow()) routines.value = listed;
    } catch {
      // The list stays as it was.
    }
  }

  // Read when Details shows them, again when the bot or chat changes; a card with no bot (a person's) reads nothing.
  let readFor = null;
  watch([() => bot().id, () => chat()?.id ?? null, tab], ([botId]) => {
    const where = whereNow();
    if (where === readFor || !botId || tab.value !== "details") return;
    readFor = where;
    highlightedRoutineId.value = "";
    loadRoutines();
  }, { immediate: true });
  watch(news, () => {
    if (tab.value === "details" && bot().id) refreshRoutines();
  });

  return { routines, routinesLoaded, toggleRoutine, switchingRoutines, highlightedRoutineId, routineMenu, pendingRoutineDelete, openRoutineMenu, deleteRoutine };
}
