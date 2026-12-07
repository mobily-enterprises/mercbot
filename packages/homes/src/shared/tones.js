import { hasPermission } from "@jskit-ai/kernel/shared/support";

// A home's tone (D-276): how its bots sound in chats, one of five levels, each with one fixed text the bot is told in its
// turn's state note, at the very end of its request, never in its instructions or tools (D-274's layers 1–3), so a change
// costs nothing cached and applies on the next reply. The home's is its owners' (Neutral until one is chosen); each bot
// follows it unless its own is set. A tone shapes chat replies only: every text says that what the bot writes that is
// kept or sent stays plain. A chat inside an app is never more playful than Neutral.

/** The five levels, most serious first, as they're stored (`home_tones.tone`, `bots.tone`) and offered. */
export const TONES = Object.freeze(["serious", "balanced", "neutral", "playful", "very_playful"]);

/** A home's tone until its owners choose one, and a chat inside an app's most playful. */
export const DEFAULT_TONE = "neutral";

/** What a bot's tone setting says to follow its home's (stored as null). */
export const HOME_TONE = "home";

/** Each level's name, as the welcome chat and Settings offer it. */
export const TONE_LABELS = Object.freeze({
  serious: "Serious",
  balanced: "Serious but balanced",
  neutral: "Neutral",
  playful: "Slightly playful",
  very_playful: "Very playful"
});

/** What every level's text ends with: a tone is for chat replies, never for what is kept or sent. */
export const CHAT_ONLY =
  "This is for your chat replies only: anything you write that is kept or sent (app records, files, pages, documents, " +
  "emails, messages to other people, drafts, cards) stays plain unless the person asks for a style.";

const said = (words) => `${words} ${CHAT_ONLY}`;

/** Each level's one fixed text, as the bot reads it in its state note. */
export const TONE_TEXTS = Object.freeze({
  serious: said("Serious: be businesslike and to the point. Joking isn't welcome here, so don't joke, tease or use emojis."),
  balanced: said(
    "Serious but balanced: stay serious and focused, in a warm way, never stiff; when someone jokes, don't scold them, just carry on."
  ),
  neutral: said(
    "Neutral: neither serious nor silly. Be plain and friendly, and take a joke or a serious word in the same easy way."
  ),
  playful: said("Slightly playful: be friendly and light, with the occasional joke where it fits; an emoji now and then is fine."),
  very_playful: said(
    "Very playful: have fun, be silly and joke, emojis welcome, but not in every reply, and never at the cost of getting things right."
  )
});

/** Whether a value is one of the five levels. @param {unknown} value */
export const isTone = (value) => typeof value === "string" && TONES.includes(value);

/**
 * The tone a bot's chats follow outside apps: its own when it has one, else its home's.
 * @param {string | null | undefined} homeTone
 * @param {string | null | undefined} botTone
 */
export function effectiveTone(homeTone, botTone) {
  if (isTone(botTone)) return botTone;
  return isTone(homeTone) ? homeTone : DEFAULT_TONE;
}

/**
 * The tone of one chat turn: the bot's effective tone, and in a chat inside an app (`inApp`) never more playful than
 * Neutral (Serious and Serious but balanced keep their own).
 * @param {{ homeTone?: string | null, botTone?: string | null, inApp?: boolean }} turn
 */
export function turnTone({ homeTone = null, botTone = null, inApp = false }) {
  const tone = effectiveTone(homeTone, botTone);
  return inApp && TONES.indexOf(tone) > TONES.indexOf(DEFAULT_TONE) ? DEFAULT_TONE : tone;
}

/** The state note's line for a turn's tone. @param {string} tone one of TONES */
export const toneLine = (tone) => `- Your tone: ${TONE_TEXTS[tone]}`;

/**
 * Who may change a home's tone and its bots' own (D-276): the home's owners alone (`homes.tone.change`, which only the
 * owner's "*" grants: config/roles.js), not its admins or makers of bots.
 */
export const TONE_PERMISSION = "homes.tone.change";

/**
 * Whether the person may change the home's tone and its bots' own.
 * @param {{ permissions?: string[] } | null | undefined} holder a request, or a call's context
 */
export const mayChangeTone = (holder) => hasPermission(holder?.permissions, TONE_PERMISSION);
