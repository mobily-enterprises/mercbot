import { referenceOf } from "./messageMenus.js";

// The work light (amazing mode, plan item 25, design P20; J3, J4): while a bot works for the person, the room's screen
// slot (MercbotScreenSlot.vue) shows it. A bot working through its to-do list (update_todos, the chat's "todos" card,
// MercbotTodoCard.vue) is drawn as a blueprint of the app it builds, one part a step (a table, a screen, its logic, its
// tests), each lit as its step is done; the step under way turns amber when the turn failed (its newest message the
// failure, with its reference: messageMenus.js referenceOf), with "try another way". A bot working without a list is a
// plain drawing; the computer's own live picture, while it's awake, is the slot's own. Away from the room, its door
// wears a progress ring (MercbotDoorRow.vue), a still arc set by the steps done, whose peek offers Go there and Stop;
// and work for the person that ends while they're elsewhere calls them (useWorkLight.js, the calls of item 17). Pure, so
// the rules are tested once; useWorkLight.js keeps it live from the chats' work as useChatWork.js knows it.

/** The key the shell provides its work light under (useWorkLight.js): `{ on, of(chatId), tryAnotherWay, leave }`. */
export const WORK_LIGHT_KEY = Symbol("mercbot.work-light");

/** How many parts a blueprint draws at most: the step under way always among them. */
export const BLUEPRINT_SHOWN = 8;

/** The slot's size, in the scene's world (tappables.js SCREEN_SLOT), which a blueprint is drawn in. */
const SLOT = Object.freeze({ w: 140, h: 84, pad: 8, gap: 6 });

/** Nothing working, nothing to show. */
export const IDLE = Object.freeze({ show: "", working: false, mine: false, bot: "", status: "", steps: [], done: 0, total: 0, fraction: null, failedStep: "" });

/**
 * What the shell provides: what a chat's slot and door show of its work, and the amber blueprint's two chips.
 * @typedef {{ on: boolean, of: (chatId: string) => ReturnType<typeof lightOf>, tryAnotherWay: (chatId: string) => unknown,
 *   leave: (chatId: string) => void }} WorkLight
 */

/**
 * No work light, where no shell provides one (Classic, a header drawn on its own).
 * @type {WorkLight}
 */
export const NO_WORK_LIGHT = Object.freeze({ on: false, of: () => IDLE, tryAnotherWay: () => {}, leave: () => {} });

// Which part of an app a step builds, by its words: its data, what people see, what's checked, else its logic.
const PARTS = [
  ["tests", /\b(test|tests|tested|testing|check|checks|verify)\b/iu],
  ["table", /\b(table|tables|data|field|fields|record|records|column|columns)\b/iu],
  ["screen", /\b(screen|screens|form|forms|list|page|pages|view|views|board|layout|menu)\b/iu]
];

/** The part a step builds: "table", "screen", "tests", or "logic" for anything else. */
export function partOf(text) {
  return PARTS.find(([, words]) => words.test(String(text || "")))?.[0] || "logic";
}

/**
 * The to-do list the bots working (`botIds`, their ids) keep in a chat: the newest "todos" card one of them wrote, or
 * null when there's none, or the newest is a list the person's Stop dropped (D-172).
 * @param {Array<object>} messages the chat's loaded messages, oldest first
 * @param {string[]} botIds
 */
export function latestList(messages, botIds) {
  const ids = new Set((botIds || []).map(String));
  const newest = [...(messages || [])].reverse().find((message) => message.kind === "todos" && ids.has(String(message.authorBotId)));
  return newest && !newest.body?.stopped ? newest : null;
}

/** Whether the chat's newest message is a turn's failure: a bot's sorry with its reference, or the page's error line. */
export function failedTurn(messages) {
  return Boolean(referenceOf((messages || []).at(-1)));
}

/**
 * A list's steps, each `{ text, part, state }`: "done", "doing", "todo", or, with `failing`, "failed" for the step under
 * way (the first not done, where none says it's doing).
 * @param {{ body: { items?: Array<{ text: string, status: string }> } } | null} list
 * @param {{ failing?: boolean }} [options]
 */
export function stepsOf(list, { failing = false } = {}) {
  const items = list?.body?.items || [];
  const doing = items.findIndex((each) => each.status === "doing");
  const stuck = !failing ? -1 : doing >= 0 ? doing : items.findIndex((each) => each.status !== "done");
  return items.map((each, index) => ({
    text: String(each.text || ""),
    part: partOf(each.text),
    state: index === stuck ? "failed" : ["done", "doing"].includes(each.status) ? each.status : "todo"
  }));
}

/**
 * What a chat's slot shows of its work, and its door's ring: `{ show, working, mine, bot, status, steps, done, total,
 * fraction, failedStep }`. `show` is "blueprint" while a bot works through its list, "busy" while one works without
 * one, "failed" once the work ended with the turn failed (its steps, the failing one amber), else "". `fraction` is the
 * steps done, null where no list says.
 * @param {{ working?: boolean, mine?: boolean, bot?: string, status?: string, messages?: Array<object>, botIds?: string[],
 *   ended?: boolean }} work `ended`: work ended here and the person hasn't put its result away (Leave it)
 */
export function lightOf({ working = false, mine = false, bot = "", status = "", messages = [], botIds = [], ended = false }) {
  const list = latestList(messages, botIds);
  const failing = !working && ended && failedTurn(messages);
  const steps = list ? stepsOf(list, { failing }) : [];
  const done = steps.filter((step) => step.state === "done").length;
  const show = working ? (steps.length ? "blueprint" : "busy") : failing ? "failed" : "";
  if (!show) return IDLE;
  return {
    show,
    working,
    mine,
    bot,
    status,
    steps,
    done,
    total: steps.length,
    fraction: steps.length ? done / steps.length : null,
    failedStep: steps.find((step) => step.state === "failed")?.text || ""
  };
}

/** The step the blueprint's words say it's on: the one under way, else what the status line says. */
const stepNow = (light) => light.steps.find((step) => step.state === "doing" || step.state === "failed")?.text || light.status;

/** The blueprint in words, for a screen reader: "Blueprint: 2 of 6 steps done". */
export function blueprintWords(light) {
  if (light.show === "busy") return `${light.bot || "A bot"} is working${light.status ? `: ${light.status}` : ""}`;
  if (light.show === "failed") return `Blueprint: stuck on ${light.failedStep || "a step"}`;
  return `Blueprint: ${light.done} of ${light.total} steps done`;
}

/**
 * The blueprint's parts laid out inside the slot (140 by 84), each `{ key, text, part, state, x, y, w, h }`: at most
 * BLUEPRINT_SHOWN, a window of the list keeping the step under way in view, in rows of up to four.
 * @param {Array<{ text: string, part: string, state: string }>} steps
 */
export function blueprintParts(steps) {
  const under = Math.max(0, steps.findIndex((step) => step.state === "doing" || step.state === "failed"));
  const start = Math.min(Math.max(0, under - Math.floor(BLUEPRINT_SHOWN / 2) + 1), Math.max(0, steps.length - BLUEPRINT_SHOWN));
  const shown = steps.slice(start, start + BLUEPRINT_SHOWN);
  const cols = shown.length <= 3 ? Math.max(1, shown.length) : shown.length <= 6 ? 3 : 4;
  const rows = Math.max(1, Math.ceil(shown.length / cols));
  const w = (SLOT.w - 2 * SLOT.pad - SLOT.gap * (cols - 1)) / cols;
  const h = (SLOT.h - 2 * SLOT.pad - SLOT.gap * (rows - 1)) / rows;
  return shown.map((step, index) => ({
    key: `${start + index}`,
    ...step,
    x: SLOT.pad + (index % cols) * (w + SLOT.gap),
    y: SLOT.pad + Math.floor(index / cols) * (h + SLOT.gap),
    w,
    h
  }));
}

// A shape: an SVG tag and its attributes, drawn in the part's own box with the slot's ink.
const box = (x, y, width, height, more = {}) => ["rect", { x, y, width, height, ...more }];
const path = (d) => ["path", { d }];
const dot = (cx, cy, r) => ["circle", { cx, cy, r }];

/**
 * A part's drawing in its box (`w` by `h`), as shapes `[tag, attributes]`, lines only: a table's header and rows, a
 * screen's bar and block, logic's two nodes and their link, tests' tick in a circle.
 */
export function partShapes(part, w, h) {
  const r = Math.min(w, h) * 0.2;
  if (part === "table") return [box(1, 1, w - 2, h - 2, { rx: 2 }), path(`M1 ${h * 0.32} H${w - 1} M1 ${h * 0.66} H${w - 1} M${w * 0.4} ${h * 0.32} V${h - 1}`)];
  if (part === "screen") return [box(1, 1, w - 2, h - 2, { rx: 3 }), path(`M1 ${h * 0.26} H${w - 1}`), box(w * 0.18, h * 0.42, w * 0.64, h * 0.38, { rx: 1 })];
  if (part === "tests") {
    return [dot(w / 2, h / 2, Math.min(w, h) * 0.38), path(`M${w / 2 - r} ${h / 2} l${r * 0.7} ${r * 0.7} l${r * 1.3} ${-r * 1.4}`)];
  }
  return [dot(w * 0.25, h / 2, r), dot(w * 0.75, h / 2, r), path(`M${w * 0.25 + r} ${h / 2} H${w * 0.75 - r}`)];
}

/**
 * The door's ring for `fraction` of the steps done, on a circle of radius `r`: its arc as an SVG dash, `known` false
 * (a short arc, still) while no list says how far it got.
 * @param {number | null} fraction
 * @param {number} r
 */
export function ringArc(fraction, r) {
  const whole = 2 * Math.PI * r;
  const known = typeof fraction === "number";
  return { dash: `${whole * (known ? Math.min(1, Math.max(0, fraction)) : 1 / 8)} ${whole}`, known };
}

/** How far the work got, in words: "2 of 6 steps done: List screen.", or its status line. */
function progressWords(light) {
  const now = stepNow(light);
  if (light.total) return `${light.done} of ${light.total} steps done${now ? `: ${now}` : ""}.`;
  return now ? `${now}.` : "Working on it.";
}

/** The ring's name, for a screen reader: "Builder is working in Workshop: 2 of 6 steps done. Go there or stop". */
export function ringName(light, title) {
  const far = light.total ? `${light.done} of ${light.total} steps done` : "working on it";
  return `${light.bot || "A bot"} is working in ${title}: ${far}. Go there or stop`;
}

/**
 * The ring's peek (MercbotPeek.vue's `{ title, line, actions }`): who works, how far, and Go there (its door's own "goto")
 * then Stop.
 * @param {ReturnType<typeof lightOf>} light
 */
export function ringPeek(light) {
  return {
    title: `${light.bot || "A bot"} is working`,
    line: progressWords(light),
    actions: [{ id: "goto", label: "Go there", primary: true }, { id: "stop", label: "Stop", primary: false }]
  };
}

/** What the call says when work for the person ends elsewhere: ready, or the step it got stuck on. */
export function finishedLine({ bot, failedStep }) {
  const who = bot || "Your bot";
  return failedStep ? `${who} got stuck on ${failedStep}. Want me to try another way?` : `${who}: ready, have a look!`;
}

/** What "try another way" puts in the composer, ready to send. */
export const anotherWayLine = (failedStep) => `Could you try another way${failedStep ? ` for ${failedStep}` : ""}?`;

/**
 * The room calls (the waiting model's, roomCalls.js) with finished work's joined in, newest first: one call a room, a
 * room's own call (a card, a mention) first, as it asks more of the person.
 * @param {Array<{ chatId: string, at: number }>} calls
 * @param {Array<{ chatId: string, at: number }>} finished
 */
export function withFinished(calls, finished) {
  const calling = new Set(calls.map((call) => String(call.chatId)));
  return [...calls, ...finished.filter((call) => !calling.has(String(call.chatId)))]
    .sort((a, b) => b.at - a.at || Number(b.chatId) - Number(a.chatId));
}
