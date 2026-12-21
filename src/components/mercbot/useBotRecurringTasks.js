import { ref, watch } from "vue";
import { appsApi } from "../apps/appsApi.js";
import { chatsApi } from "./chatsApi.js";
import { routineTask, watchTask } from "./recurringTaskActions.js";

/**
 * A bot card's recurring tasks (D-132): its routines (D-112: a routine belongs to a bot in a chat) and its watches, in
 * one list. From a chat, its routines in that chat; beside another chat, its routines in every chat the person can open.
 * Its watches are all its own the person can see, either way. Read when Details shows them, again when the bot or chat
 * changes, and quietly again when the open chat's `news` changes (chatView.js detailsNews: Mercbot's own lines and
 * routines' runs, never each message); an answer for where the card was before a quick switch is dropped. Each row
 * acts on its own task (MercbotRecurringTaskRow.vue); `changed` and `deleted` show what it did at once.
 * @param {{
 *   bot: () => import("../../types.js").Bot,
 *   chat: () => import("../../types.js").Chat | null,
 *   chatTitleOf: (chatId: string | null) => string | null,
 *   tab: import("vue").Ref<string>,
 *   news: () => string | null
 * }} options
 */
export function useBotRecurringTasks({ bot, chat, chatTitleOf, tab, news }) {
  const tasks = ref([]);
  const tasksLoaded = ref(false);
  // They couldn't be read: said in place, with Try again, never as a bot with none.
  const tasksProblem = ref(false);

  async function read() {
    const shown = bot();
    const face = { id: String(shown.id), name: shown.name };
    const chatId = chat()?.id ?? null;
    const [routines, watches] = await Promise.all([
      chatId ? chatsApi.routinesIn(chatId, face.id) : chatsApi.routinesOf(face.id),
      appsApi.watches(face.id)
    ]);
    return [
      ...routines.routines.map((routine) => routineTask(routine, face)),
      ...watches.watches.map((entry) => watchTask(entry, face, chatTitleOf(entry.chatId == null ? null : String(entry.chatId))))
    ];
  }

  // Where the card is: its bot, and the open chat or none.
  const whereNow = () => `${bot().id}:${chat()?.id ?? ""}`;

  async function loadTasks() {
    const where = whereNow();
    tasksLoaded.value = false;
    tasksProblem.value = false;
    try {
      const listed = await read();
      if (where !== whereNow()) return;
      tasks.value = listed;
    } catch {
      if (where !== whereNow()) return;
      tasks.value = [];
      tasksProblem.value = true;
    }
    tasksLoaded.value = true;
  }

  async function refreshTasks() {
    const where = whereNow();
    try {
      const listed = await read();
      if (where === whereNow()) tasks.value = listed;
    } catch {
      // The list stays as it was.
    }
  }

  const keyOf = (task) => `${task.kind}:${task.id}`;
  /** A row switched its task: shown as it is now. */
  function taskChanged(task) {
    tasks.value = tasks.value.map((entry) => (keyOf(entry) === keyOf(task) ? task : entry));
  }
  /** A row deleted its task. */
  function taskDeleted(task) {
    tasks.value = tasks.value.filter((entry) => keyOf(entry) !== keyOf(task));
  }

  // Read when Details shows them, again when the bot or chat changes; a card with no bot (a person's) reads nothing.
  let readFor = null;
  watch([() => bot().id, () => chat()?.id ?? null, tab], ([botId]) => {
    const where = whereNow();
    if (where === readFor || !botId || tab.value !== "details") return;
    readFor = where;
    loadTasks();
  }, { immediate: true });
  watch(news, () => {
    if (tab.value === "details" && bot().id) refreshTasks();
  });

  return { tasks, tasksLoaded, tasksProblem, loadTasks, taskChanged, taskDeleted };
}
