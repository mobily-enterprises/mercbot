// Amazing mode's welcomes (plan item 13): a device switching to Amazing! for the first time is offered the getting-to-know
// welcome (G-13: a person who started in Classic never met it), and someone arriving in a home by invitation is welcomed
// by its Mercbot, naming who invited them when that can only be one person. Each says once, on this device: what was
// said is kept here (`mercbot.welcomes`), apart from the shell's preferences. Pure but for that note, so the rules are
// tested once; MercbotWelcomeCard.vue says them, as a card in Mercbot's chat.

const STORAGE_KEY = "mercbot.welcomes";

/** What this device has been welcomed to: `switched` (Amazing! after Classic), and each home's arrival and setup, by slug. */
export function readWelcomes(storage = pageStorage()) {
  try {
    const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) || "{}");
    const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
    return { switched: parsed?.switched === true, arrived: record(parsed?.arrived), setup: record(parsed?.setup) };
  } catch {
    return { switched: false, arrived: {}, setup: {} };
  }
}

/**
 * Notes one welcome said on this device: `{ switched: true }`, `{ arrived: slug }` or `{ setup: slug }`.
 * @param {{ switched?: boolean, arrived?: string, setup?: string }} said
 */
export function noteWelcome(said, storage = pageStorage()) {
  const now = readWelcomes(storage);
  const next = {
    switched: now.switched || said.switched === true,
    arrived: said.arrived ? { ...now.arrived, [said.arrived]: true } : now.arrived,
    setup: said.setup ? { ...now.setup, [said.setup]: true } : now.setup
  };
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // A browser that keeps nothing says it again next time: no harm.
  }
  return next;
}

// Mercbot's chat made for the person as the home's page opened, before the shell: someone invited to the home alone has
// only its everyone chat, so their first visit gets their chat with him from the welcome (POST /chats/welcome), which
// starts a newcomer at "intro-greet" (onboarding.js). The shell takes it as made on this page, so its arrival welcome
// shows (useAmazingShell.js), once. Noted in this tab's storage, which the shell reads as it opens.
const MADE_KEY = "mercbot.welcomeChatMade";

/**
 * Notes the chat the home's welcome answered: made for someone new to the home when it starts at "intro-greet".
 * @param {{ onboardingStep?: string | null } | null | undefined} chat
 */
export function noteWelcomeChat(chat, storage = tabStorage()) {
  try {
    if (chat?.onboardingStep === "intro-greet") storage?.setItem(MADE_KEY, "1");
    else storage?.removeItem(MADE_KEY);
  } catch {
    // A browser that keeps nothing shows no arrival welcome: no harm.
  }
}

/** Whether the home's welcome just made the person's chat with Mercbot; asked once, it's forgotten. */
export function takeWelcomeChatMade(storage = tabStorage()) {
  try {
    const made = storage?.getItem(MADE_KEY) === "1";
    storage?.removeItem(MADE_KEY);
    return made;
  } catch {
    return false;
  }
}

/** This tab's storage, or none outside a browser. */
function tabStorage() {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  return typeof window === "undefined" ? null : window.sessionStorage;
}

/** The page's storage, or none outside a browser. */
function pageStorage() {
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  return typeof window === "undefined" ? null : window.localStorage;
}

/**
 * Whether a change of mode is this device's first switch to Amazing!: from Classic (a device answering the setup's
 * question has no mode before, and meets the welcome as its home opens), never said before here.
 * @param {string} before the mode it was
 * @param {string} now the mode it is
 * @param {{ switched: boolean }} welcomes
 */
export const firstSwitch = (before, now, welcomes) => before === "classic" && now === "amazing" && !welcomes.switched;

/** A first name, from what the home calls someone. */
const firstNameOf = (name) => String(name || "").trim().split(/\s+/u)[0] || "";

/**
 * Who invited the person, when only one other person in the home can invite anyone (its owners and admins): then it can
 * only have been them; "" when several could have, or the person is one of them.
 * @param {Array<{ id: string, name: string, role: string }>} people the home's people
 * @param {string} me
 */
export function inviterOf(people, me) {
  const inviters = (people || []).filter((person) => ["owner", "admin"].includes(person.role));
  if (inviters.some((person) => String(person.id) === String(me))) return "";
  return inviters.length === 1 ? inviters[0].name : "";
}

/**
 * The welcome a card says, `{ kind, title, lines, offer }`: `offer` the line it can send to Mercbot (the getting-to-know
 * welcome, by asking for it) or "" for none.
 * - "switched": the device's first switch to Amazing!.
 * - "arrived": someone arriving by invitation (`inviter` "" when it can't be known), in `homeName`.
 * @param {{ kind: "switched" | "arrived", guideName?: string, homeName?: string, myName?: string, inviter?: string }} about
 */
export function welcomeWords({ kind, guideName = "Mercbot", homeName = "", myName = "", inviter = "" }) {
  const first = firstNameOf(myName);
  const tap = "Tap me whenever you need something.";
  if (kind === "arrived") {
    const home = homeName || "your new home";
    return {
      kind,
      title: first ? `Welcome to ${home}, ${first}!` : `Welcome to ${home}!`,
      lines: [
        ...(inviter ? [`${firstNameOf(inviter)} invited you.`] : []),
        `I'm ${guideName}, this home's helper. ${tap}`
      ],
      offer: ""
    };
  }
  return {
    kind,
    title: first ? `Hi ${first}, welcome to Amazing!` : "Welcome to Amazing!",
    lines: [`It's all here: rooms are places, and I'm in every one. ${tap}`, "Shall we get to know each other first?"],
    offer: "Let's start over: get to know me."
  };
}
