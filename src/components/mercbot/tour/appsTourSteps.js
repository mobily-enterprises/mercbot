// The apps tour's steps (D-278): a guided walk over the home's real screens, in this order, each card in Mercbot's words
// beside the control it shows. Pure, so the tour's state (useAppsTour.js) and its card (MercbotTourCard.vue) only follow
// it. A card's `anchors` name the controls it points at, the first one on screen winning: a `data-tour` name on the
// shell's own parts or inside an app's frame, or `{ frame, text }` for words shown in an app's frame.

/** The six things the tour teaches, in order; the three that need the home's Calendar say so. */
export const TOUR_STEPS = Object.freeze([
  { id: "what", needsCalendar: false },
  { id: "many", needsCalendar: false },
  { id: "open", needsCalendar: true },
  { id: "ask", needsCalendar: true },
  { id: "chat", needsCalendar: true },
  { id: "close", needsCalendar: false }
]);

/** The one message the tour suggests, which the person sends themselves: the only AI call the tour causes. */
export const SUGGESTION = "Add lunch with Sam to Calendar for tomorrow at 1pm";
/** The event that message adds, as Calendar shows it. */
export const EVENT_TITLE = "Lunch with Sam";

const SKIP_TOUR = { label: "Skip tour", action: "skipTour", kind: "skip" };
const SKIP_STEP = { label: "Skip this step", action: "skipStep", kind: "text" };
const NEXT = { label: "Next", action: "next", kind: "main" };
const DONE = { label: "Done", action: "done", kind: "main" };
const AGAIN = "Take this tour again any time from Help and support in your account menu.";
const BAR_GOES = "Open apps stay in the bar until you close the last one, then the bar goes.";

/** What's new asks first (the server's "whats_new"): Not now counts as seen. */
export const OFFER = Object.freeze({
  title: "New: apps. A 1-minute tour?",
  body: "See what apps are and how your bots use them, on your own screens.",
  buttons: [{ label: "Take the tour", action: "take", kind: "main" }, { label: "Not now", action: "notNow", kind: "skip" }],
  anchors: [],
  inSidebar: false
});

const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * A step's card at one of its stages: "show" (nothing to wait for), "wait" (for the real thing), "done" (it happened),
 * or a fallback when it can't ("missing": no Calendar; "failed": Calendar didn't finish opening; "working" and "late":
 * the chat's bot hasn't added the event yet; "question": it is asking the person something first; "nochat": no chat with
 * a bot is open; "none": no app is open to close).
 * @param {{ step: string, stage: string, phone: boolean, appName: string, botName: string, chatBot: string, slug?: string }} at
 *   `appName` the home's Calendar's name, `botName` its bot's, `chatBot` the open chat's one bot ("" for several), `slug`
 *   Calendar's
 * @returns {{ title: string, body: string, buttons: { label: string, action: string, kind: string }[], anchors: (string | { frame: string, text: string })[], inSidebar: boolean }}
 */
export function cardFor({ step, stage, phone, appName, botName, chatBot, slug = "" }) {
  const app = appName || "Calendar";
  const bot = botName || "its bot";
  const chatter = chatBot || "your bot";
  const card = (title, body, buttons, anchors = [], inSidebar = false) => ({ title, body, buttons: [...buttons, SKIP_TOUR], anchors, inSidebar });
  const last = (title, body) => ({ title, body, buttons: [DONE], anchors: [], inSidebar: false });
  const cards = {
    "what/show": () => card("What an app is",
      "An app is a small program in your home, like Calendar. You open it to see and change things, and your bots can use it for you.",
      [NEXT], ["apps", "botapp-center"], true),
    "many/show": () => card("One of many",
      "BotApp Center has more to add from Get BotApps, and the Builder makes a new one whenever you ask it in a chat.",
      [NEXT], ["botapp-center"], true),
    "open/wait": () => card(`Open ${app}`, `Open ${app} from your Apps, or with the button below.`,
      [{ label: `Open ${app}`, action: "openCalendar", kind: "main" }, SKIP_STEP], [`app-${slug}`], true),
    "open/done": () => card("Open apps wait at the bottom",
      "Each app you open gets a place in this bar, so you can switch between it and your chats.", [NEXT], ["app-bar"]),
    "open/missing": () => card("No Calendar here",
      "This home has no Calendar, so the tour can't open one. Find apps in BotApp Center, or skip this part.",
      [{ label: "Open BotApp Center", action: "openCenter", kind: "main" }, SKIP_STEP]),
    "ask/wait": () => card(`Ask ${bot}`, `${capital(bot)} is ${app}'s own bot. Press Ask ${bot} to chat with it right inside the app.`,
      [SKIP_STEP], ["app-ask-bot"]),
    "ask/done": () => card(`Ask ${bot}`, `${capital(bot)}'s chat is open beside ${app}. Ask it about your days, such as what's on this week.`,
      [NEXT], ["app-ask-bot"]),
    "ask/failed": () => card(`${app} didn't open`,
      `${app} didn't finish opening, so Ask ${bot} isn't there. Open it again from the bar, or skip this step.`, [SKIP_STEP]),
    "chat/wait": () => card("Use it from any chat",
      `You don't need to open an app to use it. Your message is ready below: send it, and ${chatter} adds the event to ${app}.`,
      [{ label: "Go to the message", action: "toMessage", kind: "main" }, SKIP_STEP], ["composer"]),
    "chat/working": () => card("Use it from any chat", `Waiting for ${chatter} to add it to ${app}…`, [SKIP_STEP], ["composer"]),
    "chat/question": () => card("Use it from any chat", `${capital(chatter)} is asking you something. Answer it, then the tour carries on.`,
      [SKIP_STEP], ["question", "composer"]),
    "chat/late": () => card(`Nothing in ${app} yet`, `${capital(chatter)} may still be working on it. Wait a little longer, or skip this step.`,
      [SKIP_STEP], ["composer"]),
    "chat/nochat": () => card("Use it from any chat", "Open a chat with a bot to try this, or skip this step.", [SKIP_STEP]),
    "chat/done": () => card("There it is", `${EVENT_TITLE} is in ${app} for tomorrow at 1pm. ${capital(chatter)} added it from your chat.`,
      [NEXT], [{ frame: slug, text: EVENT_TITLE }, `app-frame-${slug}`]),
    "close/wait": () => card("Close it when you're done",
      `${phone ? `Press and hold ${app} in the bar, then Close app.` : `Point at ${app} in the bar and press its ×.`} ${BAR_GOES}`,
      [SKIP_STEP], [`app-bar-${slug}`, "app-bar"]),
    "close/done": () => last("You're all set", `The bar went with your last app. ${AGAIN}`),
    "close/none": () => last("Closing apps", `Open apps stay in a bar at the bottom until you close the last one, then the bar goes. ${AGAIN}`)
  };
  const make = cards[`${step}/${stage}`];
  if (!make) throw new Error(`The apps tour has no card for ${step}/${stage}.`);
  return make();
}

/**
 * The step after `index` when the person skips it: the next one, past those that need Calendar when the home has none;
 * TOUR_STEPS.length past the last.
 * @param {number} index
 * @param {{ calendar: boolean }} home
 */
export function laterStep(index, { calendar }) {
  let next = index + 1;
  while (next < TOUR_STEPS.length && !calendar && TOUR_STEPS[next].needsCalendar) next += 1;
  return next;
}

const MARGIN = 16;
const GAP = 16;

/**
 * Where the card stands, in the window's pixels: on a computer beside its control (right, else left, else below, else
 * above, inside the window), or in the middle with none; on a phone a bottom card (`bottom`), just above its control
 * when that is in the lower half of the screen (the bar at the foot).
 * @param {{ target: { top: number, left: number, right: number, bottom: number } | null, card: { width: number, height: number }, viewport: { width: number, height: number }, phone: boolean }} where
 * @returns {{ left: number, top: number } | { bottom: number }}
 */
export function placeCard({ target, card, viewport, phone }) {
  if (phone) return { bottom: target && target.top >= viewport.height / 2 ? viewport.height - target.top + 12 : MARGIN };
  const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
  const across = (value) => clamp(value, MARGIN, viewport.width - MARGIN - card.width);
  const down = (value) => clamp(value, MARGIN, viewport.height - MARGIN - card.height);
  if (!target) return { left: Math.round((viewport.width - card.width) / 2), top: Math.round((viewport.height - card.height) / 2) };
  if (target.right + GAP + card.width <= viewport.width - MARGIN) return { left: target.right + GAP, top: down(target.top) };
  if (target.left - GAP - card.width >= MARGIN) return { left: target.left - GAP - card.width, top: down(target.top) };
  if (target.bottom + GAP + card.height <= viewport.height - MARGIN) return { left: across(target.left), top: target.bottom + GAP };
  return { left: across(target.left), top: down(target.top - GAP - card.height) };
}

/**
 * What a key does to the tour: Escape skips it, wherever the focus is on the page; Enter on the card itself takes its
 * main button. Everything else, Tab included, is the page's, so the control the card shows stays reachable.
 * @param {{ key: string, target: unknown }} event
 * @param {unknown} card the card's element
 * @returns {"skipTour" | "primary" | null}
 */
export function tourKey(event, card) {
  if (event.key === "Escape") return "skipTour";
  if (event.key === "Enter" && event.target === card) return "primary";
  return null;
}
