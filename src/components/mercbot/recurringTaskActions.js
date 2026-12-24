import { changesOn } from "@local/apps/shared";
import { routineState } from "@local/bots/shared/routineState";
import { appsApi } from "../apps/appsApi.js";
import { chatsApi } from "./chatsApi.js";

// What a recurring task (D-132) can do, and the words for it, the same wherever one shows: Settings → Recurring tasks,
// a chat's details and a bot's card (MercbotRecurringTaskRow.vue). A task is in the Recurring tasks list's shape
// (packages/bots/src/server/recurringTasks.js): { id, kind: "routine" | "watch" | "job", name, state, can, where, bot }.
// Each kind keeps its own rules (`can`): anyone pauses a routine or a watch, only its maker resumes it, as it runs as
// them; only the home's owners and admins switch an app's jobs, which have no Delete here.

/** Whether a task is on: a routine or watch that's failing was paused for it, but a job whose last run failed is still on. */
export const switchedOn = (task) => (task.kind === "job" ? task.state !== "paused" : task.state === "running");

/** Whether the person may press its switch now. */
export const switchable = (task) => Boolean(switchedOn(task) ? task.can.pause : task.can.resume);

/**
 * Whether the person may resume it once it's paused, so a pause offers Undo (D-237): a routine's maker (who may edit
 * it, recurringTasks.js `can.edit`), a watch's (`madeByYou`), and for an app's job whoever may pause it.
 */
export function resumableByMe(task) {
  if (task.kind === "job") return Boolean(task.can.pause || task.can.resume);
  return Boolean(task.kind === "routine" ? task.can.edit : task.madeByYou);
}

/** Why its switch can't be pressed, its tooltip; "" when it can. */
export function switchNote(task) {
  if (switchable(task)) return "";
  if (task.kind === "job") return "Only the home's owners and admins can switch an app's jobs.";
  return "Only the person who set it up can resume it.";
}

/** Its switch's name: what pressing it does. */
export const switchLabel = (task) => `${switchedOn(task) ? "Pause" : "Resume"} “${task.name}”`;

/** The one question before Delete, the same everywhere. */
export const deleteQuestion = (task) => ({ title: `Delete “${task?.name || ""}”?`, text: "It stops for good. This can't be undone.", confirmLabel: "Delete" });

/** What the snackbar says once it's done. */
export const doneWords = {
  paused: (task) => `Paused “${task.name}”`,
  resumed: (task) => `Resumed “${task.name}”`,
  deleted: (task) => `Deleted “${task.name}”`
};

/** Turns it on or off through its own kind's route. */
export function switchTask(task, on) {
  if (task.kind === "routine") return chatsApi.switchRoutine(task.id, on);
  if (task.kind === "watch") return appsApi.setWatch(task.id, on);
  return appsApi.setScriptEnabled(task.where.appSlug, task.key, on);
}

/** Deletes a routine or a watch through its own kind's route; an app's job is deleted with its app, never here. */
export function deleteTask(task) {
  if (task.kind === "routine") return chatsApi.removeRoutine(task.id);
  if (task.kind === "watch") return appsApi.removeWatch(task.id);
  throw new Error("An app's job is removed with its app.");
}

/** The task as it is once switched, until its place reads it again. */
export function switchedTask(task, on) {
  const mine = resumableByMe(task);
  return {
    ...task,
    state: on ? "running" : "paused",
    why: null,
    nextRunAt: on ? task.nextRunAt : null,
    can: { ...task.can, pause: on && (task.kind !== "job" || mine), resume: !on && mine }
  };
}

/**
 * Whether it has a place to open from where it's shown: its app, or a chat other than the one it's shown beside
 * (`hereChatId`, null for none); a watch with no chat has none.
 */
export const opensElsewhere = (task, hereChatId = null) => Boolean(task.where.appSlug) ||
  (task.where.chatId != null && String(task.where.chatId) !== String(hereChatId ?? ""));

/**
 * Its menu, the same everywhere: Pause or Resume where its switch allows, Open chat (or Open app for a job) unless it's
 * shown beside its chat (`hereChatId`), Edit for a routine its maker may edit (through its chat, where only they change
 * it), and Delete where it may be deleted.
 * @param {Record<string, any>} task
 * @param {{ toggle: () => void, open: () => void, edit: () => void, remove: () => void }} actions
 * @param {{ hereChatId?: string | null }} [where] the chat it's shown beside
 */
export function menuOf(task, { toggle, open, edit, remove }, { hereChatId = null } = {}) {
  const on = switchedOn(task);
  const app = Boolean(task.where.appSlug);
  return [
    ...(switchable(task) ? [{ title: on ? "Pause" : "Resume", icon: on ? "$pause" : "$play", run: toggle }] : []),
    ...(opensElsewhere(task, hereChatId) ? [{ title: app ? "Open app" : "Open chat", icon: app ? "$apps" : "$chat", run: open }] : []),
    ...(task.kind === "routine" && task.can.edit ? [{ title: "Edit", icon: "$edit", run: edit }] : []),
    ...(task.kind !== "job" && task.can.delete ? [{ title: "Delete", icon: "$delete", danger: true, run: remove }] : [])
  ];
}

/**
 * A routine as its chat lists it (chatsApi.routinesIn, packages/bots/src/server/chatRoutines.js), in the Recurring tasks
 * list's shape, so a chat's details show it with the same row: running, Paused, or paused after its failed runs, or
 * waiting for a bot to join (D-197), as Settings says it (routineState), and what the person may do with it, as
 * recurringTasks.js says it (anyone pauses it; resume and Edit are its maker's, `canResume`; Delete is its maker's and
 * the home's owners' and admins', `canDelete`, as the server refuses anyone else).
 * @param {Record<string, any>} routine
 * @param {{ id: string, name: string } | null} bot its bot, null for one waiting with no bot
 */
export function routineTask(routine, bot) {
  return {
    kind: "routine",
    id: String(routine.id),
    name: routine.name,
    bot,
    where: { chatId: routine.chatId == null ? null : String(routine.chatId), chatTitle: routine.chatTitle ?? null },
    schedule: routine.once ? `Once: ${routine.schedule}` : routine.schedule,
    nextRunAt: routine.enabled ? routine.nextRunAt ?? null : null,
    lastRunAt: routine.lastRunAt ?? null,
    ...routineState(routine),
    cost: null,
    can: { pause: Boolean(routine.enabled), resume: !routine.enabled && Boolean(routine.canResume), edit: Boolean(routine.canResume), delete: Boolean(routine.canDelete) }
  };
}

/**
 * A watch as its bot's list gives it (appsApi.watches, packages/apps/src/server/watches.js), in the Recurring tasks
 * list's shape (D-132), so a bot's card shows it with the same row as Settings does: running or Paused, why Mercbot
 * paused it by itself (D-134: its limit, its table removed, its bot or chat archived, its maker gone), and what the
 * person may do with it, as recurringTasks.js says it (anyone pauses or deletes it; only its maker resumes it).
 * @param {Record<string, any>} entry
 * @param {{ id: string, name: string }} bot
 * @param {string | null} chatTitle its chat's name as the person's chat list has it, null when it isn't there
 */
export function watchTask(entry, bot, chatTitle) {
  return {
    kind: "watch",
    id: String(entry.id),
    name: entry.name,
    bot,
    where: { chatId: entry.chatId == null ? null : String(entry.chatId), chatTitle },
    schedule: `When ${entry.table} records ${changesOn(entry.on)}${entry.condition ? ", if they match" : ""}`,
    nextRunAt: null,
    lastRunAt: entry.lastRunAt ?? null,
    state: entry.enabled ? "running" : entry.pausedByLimit ? "failing" : "paused",
    why: entry.pausedByLimit ? "Paused after firing more than 30 times in an hour" : (entry.pausedWhy ?? null),
    madeByYou: Boolean(entry.canResume),
    cost: null,
    can: { pause: Boolean(entry.enabled), resume: !entry.enabled && Boolean(entry.canResume), edit: false, delete: true }
  };
}
