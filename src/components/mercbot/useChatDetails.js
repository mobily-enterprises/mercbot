import { ref } from "vue";
import { chatsApi } from "./chatsApi.js";
import { routineTask } from "./recurringTaskActions.js";
import { isDirect } from "./chatView.js";

// What Chat details (MercbotChatDetails.vue, Classic's) and the Room card (MercbotRoomCard.vue, amazing mode's) share:
// a chat's name renamed in place, who may take whom out, and the chat's routines read and kept as their rows change.

/**
 * The chat's title, renamed in place by its maker and the home's owners and admins; an empty title names it by who's in
 * it. A rename that changes nothing sends nothing.
 * @param {() => import("../../types.js").Chat} chatOf
 * @param {(name: string, args: Record<string, any>) => void} command
 */
export function useChatRename(chatOf, command) {
  const renaming = ref(false);
  const titleDraft = ref("");
  function startRename() {
    titleDraft.value = chatOf().title || "";
    renaming.value = true;
  }
  function commitRename() {
    if (!renaming.value) return;
    renaming.value = false;
    const chat = chatOf();
    if ((titleDraft.value.trim() || null) !== (chat.title || null)) command("renameChat", { chatId: chat.id, title: titleDraft.value.trim() || null });
  }
  return { renaming, titleDraft, startRename, commitRename };
}

/**
 * Whether `person` may be taken out of `chat` by `me`: by its maker and the home's owners and admins (`may`,
 * chatRights), never themselves, and never out of the everyone chat, which has everyone in the home.
 */
export const mayTakeOut = (chat, person, { me, may }) => may.removeMembers && !chat.everyone && String(person.userId) !== String(me);

/**
 * A chat's routines (D-132), each as a recurring task: null while they load, "failed" when they didn't (with Try again,
 * `loadRoutines`), else the list. Only the read begun last counts: an earlier chat's answer, arriving after another chat
 * opened, is dropped. A row's change shows at once; one answering once another chat's list is shown leaves it as it is.
 * @param {() => import("../../types.js").Chat} chatOf
 * @param {(error: unknown) => void} failed
 */
export function useChatRoutines(chatOf, failed) {
  const routines = ref(null);
  const botOf = (botId) => (botId == null ? null : { id: String(botId), name: chatOf().bots.find((bot) => String(bot.botId) === String(botId))?.name || "A bot" });
  let routinesRead = 0;
  async function loadRoutines() {
    const read = ++routinesRead;
    const chatId = String(chatOf().id);
    routines.value = null;
    try {
      const listed = (await chatsApi.routinesIn(chatId)).routines || [];
      if (read === routinesRead) routines.value = listed.map((routine) => routineTask(routine, botOf(routine.botId)));
    } catch (error) {
      if (read !== routinesRead) return;
      routines.value = "failed";
      failed(error);
    }
  }
  function changedTask(task) {
    if (Array.isArray(routines.value)) routines.value = routines.value.map((entry) => (entry.id === task.id ? task : entry));
  }
  function deletedTask(id) {
    if (Array.isArray(routines.value)) routines.value = routines.value.filter((entry) => entry.id !== id);
  }
  return { routines, loadRoutines, changedTask, deletedTask };
}

/**
 * What the details beside the shell's chat show, as `{ member, chat }`, or null with no chat: the card of a member the
 * address names by `key` ("bot:<id>", "person:<id>": from Chat details, an archived bot in Bots, the palette); in a
 * direct chat, its bot's card with this chat's computer, or the other person's card; in a room, Chat details.
 * @param {string} key
 * @param {import("../../types.js").Chat | null} chat
 * @param {{ botById: (id: string) => object | null, personById: (id: string) => object | null }} team
 */
export function chatDetailsOf(key, chat, team) {
  const [kind, id] = String(key || "").split(":");
  const named = kind === "bot" ? team.botById(id) : kind === "person" ? team.personById(id) : null;
  if (named) return { member: { kind, [kind]: named }, chat: null };
  if (!chat) return null;
  const bot = isDirect(chat) ? team.botById(chat.directBotId) : null;
  if (bot) return { member: { kind: "bot", bot }, chat };
  const person = chat.directPerson ? team.personById(chat.directPerson.userId) : null;
  return person ? { member: { kind: "person", person }, chat } : { member: null, chat };
}
