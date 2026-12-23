// A person's welcome chat (D-10, D-112), and a bot's first chat with a person: a script of steps, each appending messages
// and naming the next; the page waits the step's delay, then asks the server to advance. A step waiting on a card
// (ask-name, home-tone, home-for) moves when it's answered, or on when the person types instead.
import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";
import { BotsError } from "./botsError.js";
import { cloudShape } from "./botRows.js";
import { listInWords } from "@local/account/list-in-words";
import { greetingWith, templateOf } from "./botTemplate.js";
import { writeAmazingHello, writeFirstQuestion, writeGreeting } from "./botWriting.js";
import { GETTING_TO_KNOW } from "./gettingToKnow.js";
import { isModelFailure, loggedFailure } from "./modelFailures.js";
import { createCallerReaders } from "./records/recordRows.js";
import { GENERAL } from "./templates.js";
import { defaultGreeting } from "../shared/templateBody.js";
import { MAIN_BOT } from "./mainBot.js";
import { DEFAULT_TONE, TONES, TONE_LABELS, mayChangeTone } from "@local/homes/tones";
import { STARTER_APP_BOTS } from "@local/apps/server/starterApps";
import { connectCard } from "./cardTools.js";

export const DEFAULT_BOT_NAME = MAIN_BOT.name;
const NAME_IDEAS = ["Juno", "Milo", "Iris", "Otto", "Nova", "Remy", "Ada", "Tansy", "Wren", "Theo"];

function pickNameOptions() {
  const pool = [...NAME_IDEAS];
  const picked = [];
  while (picked.length < 2) {
    picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return [...picked, DEFAULT_BOT_NAME];
}

export function firstNameOf(displayName) {
  const first = String(displayName || "").trim().split(/[\s@._-]+/u)[0] || "";
  return first ? first[0].toUpperCase() + first.slice(1) : "there";
}

const text = (body) => ({ kind: "text", role: "bot", body });

/**
 * Why a step's standard words stood in for what a bot would have written, for the log: a model call's failure in a few
 * words (modelFailure), anything else (an answer that didn't fit, a fault of Mercbot's own) by its own message, both
 * scrubbed (loggedFailure).
 * @param {unknown} error
 */
const standardBecause = (error) => (isModelFailure(error) ? loggedFailure(error) : `it failed: ${loggedFailure(error)}`);

// Phase 3 of a new home's welcome chat (D-109, D-112): once the main bot is named, while the home has no bot but it, it
// asks what the home is for. DESCRIBE opens Add bots on Describe what you need, SHOW_TEAMS on its ready-made sets;
// nothing is added until the person says so there. NO_BOTS, or typing instead, skips it. The teams themselves are never
// listed in the chat.
export const DESCRIBE = "Describe what I need";
export const SHOW_TEAMS = "Show me ready-made sets";
export const NO_BOTS = "Not now";
const ADD_BOTS = Object.freeze({ [DESCRIBE]: "describe", [SHOW_TEAMS]: "teams" });
const homeForCard = () => ({
  kind: "choice",
  role: "bot",
  body: {
    purpose: "home-for",
    question: "What's this home for? I can suggest a few bots to help with it.",
    options: [DESCRIBE, SHOW_TEAMS, NO_BOTS],
    subline: "You see them before anything is added, or just type to skip.",
    chosen: null
  }
});

// Once the main bot is named, for the home's owners (D-276): how the home's bots should sound in chats, its five levels
// most serious first, Neutral (the default) if they type instead. The answer is the home's tone.
const toneCard = () => ({
  kind: "choice",
  role: "bot",
  body: {
    purpose: "home-tone",
    question: "How should the bots in this home sound in chats?",
    options: TONES.map((tone) => TONE_LABELS[tone]),
    subline: `${TONE_LABELS[DEFAULT_TONE]} if you're not sure. You can change it, and each bot's own, any time.`,
    chosen: null
  }
});

/** The level a tone card's answer names, or null for none of them. @param {unknown} label */
const toneNamed = (label) => TONES.find((tone) => TONE_LABELS[tone] === label) ?? null;

/**
 * The welcome's first words (D-238): the first time, Mercbot's hello; for a person who has met a main bot in another
 * home (`returning`), this home's own, by its name, with the bot's.
 * @param {{ firstName: string, returning?: boolean, homeName?: string, botName?: string }} who
 */
const greetingFor = ({ firstName, returning = false, homeName = "", botName = DEFAULT_BOT_NAME }) => (returning
  ? `Welcome to ${homeName || "your new home"}, ${firstName}. I'm ${botName}, this home's main bot: rename me on my card whenever you like.`
  : `Good to have you here, ${firstName}. From now on I'll be looking after things for you, at work and at home.`);

// step -> (context) => { messages, next, rename? }
export const ONBOARDING_STEPS = {
  // A person who has met a main bot in another home (`returning`) isn't asked to name this one or told again how bots
  // work: this home's greeting, then only its own questions (D-238), its tone first for an owner (D-276).
  start: ({ firstName, returning = false, homeName = "", bot, offerBots = false, askTone = false }) => {
    if (returning) {
      return {
        next: askTone ? "home-tone" : offerBots ? "home-for" : null,
        messages: [
          text({ text: greetingFor({ firstName, returning, homeName, botName: bot?.name }) }),
          ...(askTone ? [toneCard()] : offerBots ? [homeForCard()] : [])
        ]
      };
    }
    return {
      next: "ask-name",
      messages: [
        text({ text: greetingFor({ firstName }) }),
        {
          kind: "choice",
          role: "bot",
          body: {
            purpose: "bot-name",
            question: "First things first: pick a name for me. You're free to rename me any time.",
            options: pickNameOptions(),
            chosen: null
          }
        }
      ]
    };
  },
  confirm: ({ firstName, chosenName }) => ({
    next: "rename",
    messages: [text({ text: `${chosenName} it is. Nice to meet you properly, ${firstName}!` })]
  }),
  // Named, the main bot asks an owner the home's tone (`askTone`, D-276), then what the home is for while it has no other
  // bot (`offerBots`), each card waiting at its own step for the answer (onboarding.choiceAnswered).
  rename: ({ chosenName, offerBots = false, askTone = false }) => ({
    next: askTone ? "home-tone" : offerBots ? "home-for" : "about",
    rename: chosenName,
    messages: [
      { kind: "event", role: "system", body: { text: `Renamed to ${chosenName}` } },
      ...(askTone ? [toneCard()] : offerBots ? [homeForCard()] : [])
    ]
  }),
  // The home's tone chosen (D-276): said back in a line, with the one place it doesn't reach, then the question after it.
  "tone-set": ({ chosenTone = "", offerBots = false }) => ({
    next: offerBots ? "home-for" : "about",
    messages: [
      text({
        text: `${TONE_LABELS[toneNamed(chosenTone) ?? DEFAULT_TONE]} it is. Chats inside apps stay calm: never more playful than Neutral.`
      }),
      ...(offerBots ? [homeForCard()] : [])
    ]
  }),
  // Not again for a person who has met a main bot in another home (D-238): their welcome ends here.
  about: ({ returning = false } = {}) => (returning ? { next: null, messages: [] } : {
    next: "connect",
    messages: [
      text({
        heading: "A bit about how I work:",
        bullets: [
          "I keep going on my own computer while you're away.",
          "I can link up with your accounts, like email and calendar, and use them the way you would."
        ]
      }),
      text({
        text:
          "Want to connect your email so I can find something to take off your plate straight away? I'll never send anything without your OK. Or just tell me what you need a hand with."
      })
    ]
  }),
  // The offer's Gmail card (`gmail`, its catalogue entry), made as a bot's own connect card is: signed in from, it turns
  // Connected and the bot looks through the mail by itself (connectFollowUps.js). A copy whose catalogue has no Gmail
  // shows a card that opens Connect apps.
  connect: ({ gmail = null } = {}) => {
    const subtitle = "Let your bot read and draft email for you";
    const card = gmail
      ? connectCard(gmail, "look through your email for something to take off your plate")
      : { kind: "connect", role: "bot", body: { app: "Gmail", footnote: "You can remove the account in Connect accounts at any time." } };
    return { next: "settle", messages: [{ ...card, body: { ...card.body, subtitle } }] };
  },
  settle: () => ({ next: "await-nudge", messages: [] }),
  "await-nudge": () => ({
    next: null,
    messages: [text({ text: "Whenever you're ready, the Gmail card above is still there to connect." })]
  }),

  // Amazing mode's welcome (D-322): the main bot says hello in its own words, then the chat is its conversation, getting
  // to know the person (gettingToKnow.js), with no more script.
  "amazing-start": async ({ firstName, bot, model }) => {
    let hello = "";
    try {
      hello = model ? await writeAmazingHello(model, bot, firstName) : "";
    } catch (error) {
      console.warn(`Bot ${bot.id}'s hello is the standard one: ${standardBecause(error)}`);
    }
    return { next: GETTING_TO_KNOW, messages: [text({ text: hello || `Hi ${firstName}! I've just moved in, and I'm here to help with anything.` })] };
  },

  // A bot's first chat with a person (a bot made with New bot or opened from Team, or the main bot meeting someone new):
  // a bot on one of the templates greets with its template's greeting, which asks nothing (D-203); any other
  // with a generated greeting, then a generated first question.
  "intro-greet": async ({ firstName, bot, model, templateGreeting = "" }) => {
    if (templateGreeting) return { next: null, messages: [text({ text: templateGreeting })] };
    let greeting;
    try {
      greeting = model ? await writeGreeting(model, bot, firstName) : "";
    } catch (error) {
      console.warn(`Bot ${bot.id}'s welcome is the standard one: ${standardBecause(error)}`);
      greeting = "";
    }
    return {
      next: "intro-ask",
      messages: [text({ text: greeting || `Hi ${firstName}, I'm ${bot.name}. Happy to get started whenever you are.` })]
    };
  },
  "intro-ask": async ({ bot, model }) => {
    const multi = Math.random() < 0.5;
    const standard = { question: "Where should I start helping?", options: ["Research a topic", "Keep an eye on prices", "Sort out bookings"], multi };
    // A paused home has no AI for it (D-73): its standard question, which is no failure.
    let card = standard;
    if (model) {
      try {
        card = await writeFirstQuestion(model, bot, { multi });
      } catch (error) {
        console.warn(`Bot ${bot.id}'s first question is the standard one: ${standardBecause(error)}`);
      }
    }
    return {
      next: null,
      messages: [
        {
          kind: "choice",
          role: "bot",
          body: {
            purpose: "first-task",
            question: card.question,
            subline: multi ? "Pick as many as you like" : "",
            multi,
            options: card.options,
            openOption: "Something else",
            chosen: null
          }
        }
      ]
    };
  }
};

// Steps waiting on a card, which typing instead moves on to "about".
const WAITING = new Set(["ask-name", "home-tone", "home-for"]);

/**
 * The welcome chat and every bot's first chat with a person (D-10, D-112): the person's direct chat with the home's main
 * bot, made at their first visit (POST …/chats/welcome), and the script that runs there and in a new bot's direct chat
 * with its maker. A new home's main bot is made with it, named in the chat, and so is the home's everyone chat (D-294);
 * the bot then asks what the home is for (Add bots, D-109). A turn moves the script through `afterMessage` and
 * `choiceAnswered` (chatTurns.js), in its own transaction. Every method takes the call's options last: the person is
 * its context.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {{ get: (chatId: string, options: object) => Promise<{ chat: object }> }} dependencies.chats the chat routes'
 *   service (chatMembers.js): a chat as the page shows it
 * @param {import("./types.js").ChatModel} dependencies.model writes a bot's greeting and first question
 * @param {import("@local/account/server/types").Meter} dependencies.meter whether the home's AI work is paused (D-73), and
 *   whose those calls are
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {{ findById: (workspaceId: string, options: object) => Promise<{ name?: string } | null> }} dependencies.workspaces
 *   the home's name, which its everyone chat takes and a returning person's welcome says
 * @param {(reason: string) => object} dependencies.systemContext the bots' system context: whether a person has met a
 *   main bot in another home (D-238) is read across homes
 * @param {import("./types.js").HomeTones} dependencies.tones the home's tone, which an owner's welcome sets (D-276)
 * @param {{ app: (id: string) => object | null }} dependencies.integrations the catalogue's Gmail, for the welcome's card
 */
export function createOnboarding({ records, chats, model, meter, notices, workspaces, systemContext, tones, integrations }) {
  const { bots, chats: store, messages, newBots } = records;
  const { homeOf, personOf } = createCallerReaders();
  const tell = (people, event) => notices.publishEach("bots", people.map(String), event)
    .catch((error) => console.warn("Telling people about onboarding failed; they see it on their next read.", error));

  /**
   * The person's welcome chat: their direct chat with the home's main bot, made once (two first visits at once make
   * one). In a new home the main bot comes with it, on Mercbot's general template, and the chat starts its script at
   * "start"; a home that has one greets a newcomer at "intro-greet". A home without its everyone chat gets it here too
   * (D-294). Answers the welcome chat as the chat list shows it.
   */
  async function welcome(options, { amazing = false } = {}) {
    const { chat, made, everyone } = await retryLostInsertRace(options, () => store.withTransaction(options, async (txOptions) => {
      // The one way the main bot is made (bots.ensureMain), here or when its home first needs a Builder (D-169).
      const { main, made } = await bots.ensureMain(txOptions, { madeBy: personOf(txOptions) });
      // Every home has its everyone chat, its default room (D-294): named after the home, every member and the main bot
      // in it, made once.
      let everyone = null;
      if (!(await store.everyoneChat(txOptions))) {
        const home = await workspaces.findById(homeOf(txOptions), passedOn(txOptions));
        everyone = await store.makeEveryoneChat({ title: String(home?.name || "Everyone").slice(0, 80), bots: [String(main.id)] }, txOptions);
      }
      // The home's first person starts its setup, also when a Builder they asked for made the main bot before they
      // opened this: it was made for them, and they've no chat with it yet.
      const first = made || (String(main.made_by ?? "") === String(personOf(txOptions)) && !(await store.directWith(main.id, txOptions)));
      const chat = await store.direct(main.id, txOptions, { onboardingStep: first ? (amazing ? "amazing-start" : "start") : "intro-greet" });
      if ((await messages.latestId(chat.id, txOptions)) === null) {
        await messages.append(chat.id, [{ kind: "timestamp", role: "system", body: { at: new Date().toISOString() } }], txOptions);
      }
      return { chat, made: made ? main : null, everyone };
    }));
    const people = made || everyone ? await store.everyoneIn(options) : [];
    if (made) await tell(people, { type: "bot", botId: String(made.id), change: "created" });
    if (everyone) await tell(people, { type: "chat", chatId: String(everyone.id), change: "created", homeId: String(homeOf(options)) });
    return chats.get(chat.id, options);
  }

  /** The chat's bot and its script's context: only a direct chat has a script. */
  async function scriptOf(chat, options) {
    if (!chat.direct_bot_id) return null;
    return bots.find(chat.direct_bot_id, options);
  }

  /**
   * The greeting of the template a bot is on, for the person (`firstName`, or "there"): none for Mercbot's general
   * template, whose bot introduces itself with a written greeting.
   */
  async function templateGreeting(bot, firstName, options) {
    const template = await templateOf(bot, records.homeTemplates, options);
    if (!template || (template.source === "library" && template.slug === GENERAL.slug)) return "";
    const words = template.greeting || defaultGreeting(bot.name, template.description);
    return greetingWith({ ...template, greeting: words }, bot.name, firstName === "there" ? "" : firstName);
  }

  /** Whether the welcome chat should still ask what the home is for: while it has no bot but its main one. */
  // The bots the starter apps come with (D-277: Planner, the sample Calendar's) are their apps', not the person's: they
  // don't count.
  const offersBots = async (bot, options) =>
    Boolean(bot.is_main) && !(await newBots.anyBesidesMain(options, { besides: STARTER_APP_BOTS }));
  /** Whether it should ask the home's tone (D-276): of an owner, in the main bot's setup. */
  const asksTone = (bot, options) => Boolean(bot.is_main) && mayChangeTone(options?.context);
  /** Whether the person has met a main bot in another home, so this home's welcome is the short one (D-238). */
  const returning = (bot, options) => (bot.is_main
    ? records.makers.metMainBotElsewhere(personOf(options), homeOf(options), {
      context: systemContext("see whether a person has met Mercbot in another home, so a new home's welcome is short")
    })
    : false);
  /** The home's name, as a returning person's welcome says it. */
  const homeNameOf = async (options) => String((await workspaces.findById(homeOf(options), passedOn(options)))?.name || "");

  /**
   * The step the page waited for (`expectedStep`), run once: its words come first, outside the transaction (a model
   * call is never held under the chat's lock nor made again when the transaction is retried), then are written only
   * while the chat is still at that step (another page may have moved it on). Answers the messages written and the chat.
   * @param {{ displayName?: string }} user the person, for their first name
   */
  async function advance(chatId, expectedStep, user, options) {
    const before = await store.get(chatId, options);
    const step = before.onboarding_step;
    const bot = await scriptOf(before, options);
    if (!bot || !step || step !== expectedStep || !Object.hasOwn(ONBOARDING_STEPS, step)) {
      return { messages: [], ...(await chats.get(before.id, options)) };
    }
    // The latest card's answer: the bot's name at "confirm" and "rename", the home's tone at "tone-set".
    const chosenName = (await messages.latestOfKind(before.id, "choice", options))?.body?.chosen;
    const firstName = firstNameOf(user?.displayName);
    const back = (step === "start" || step === "about") && (await returning(bot, options));
    const setup = step === "rename" || (back && step === "start");
    const askTone = setup && asksTone(bot, options);
    const offerBots = (setup || step === "tone-set") && (await offersBots(bot, options));
    // A paused home (D-73) gets the steps' own words, with no AI call.
    const paused = await meter.pausedMessage(String(bot.workspace_id));
    const result = await meter.track({ botId: String(bot.id) }, async () => ONBOARDING_STEPS[step]({
      firstName,
      chosenName,
      chosenTone: chosenName,
      offerBots,
      askTone,
      returning: back,
      homeName: back && step === "start" ? await homeNameOf(options) : "",
      templateGreeting: step === "intro-greet" ? await templateGreeting(bot, firstName, options) : "",
      gmail: step === "connect" ? integrations.app("gmail") : null,
      bot: { id: String(bot.id), name: bot.name },
      model: paused ? null : model
    }));
    const written = await retryLostInsertRace(options, () => store.withTransaction(options, async (txOptions) => {
      const chat = await store.lock(before.id, txOptions);
      if (chat.onboarding_step !== step) return [];
      // A new bot's "what first?" card is pointless once the person has already asked for something: it would arrive
      // after their message and stay open.
      const started = step === "intro-ask" && (await messages.hasUserText(chat.id, txOptions));
      const list = (started ? result.messages.filter((message) => message.kind !== "choice") : result.messages)
        .map((message) => (message.role === "bot" ? { ...message, authorBotId: String(bot.id) } : message));
      const appended = await messages.append(chat.id, list, txOptions);
      await store.moveOnboarding(chat.id, step, result.next, txOptions);
      if (result.rename) await bots.update(bot.id, { name: result.rename }, txOptions);
      return appended;
    }));
    // A renamed bot is renamed for everyone in the home.
    if (written.length && step === "rename") {
      await tell(await store.everyoneIn(options), { type: "bot", botId: String(bot.id), change: "changed" });
    }
    return { messages: written, ...(await chats.get(before.id, options)) };
  }

  /** The bot's name chosen on its naming card: the card says so, and the script moves on to confirm it. */
  async function chooseName(chatId, name, options) {
    const changed = await retryLostInsertRace(options, () => store.withTransaction(options, async (txOptions) => {
      const chat = await store.lock(chatId, txOptions, { writing: true });
      const choice = await messages.latestOfKind(chat.id, "choice", txOptions);
      const open = chat.onboarding_step === "ask-name" && choice?.body?.purpose === "bot-name" && choice.body.options.includes(name);
      if (!open || !(await store.moveOnboarding(chat.id, "ask-name", "confirm", txOptions))) {
        throw new BotsError(409, "That choice isn't open any more.", { code: "bots_choice_closed" });
      }
      return messages.setBody(choice.id, { ...choice.body, chosen: name }, txOptions);
    }));
    return { messages: [changed], ...(await chats.get(chatId, options)) };
  }

  /**
   * The person writes in their welcome chat before its greeting (chatTurns.js sendMessage, in its transaction, before
   * their message is written): the greeting comes first, so the bot's answer never arrives before its hello, and the
   * script ends there, since its cards would come after that answer and stay open (D-238). A step another page moved
   * on meanwhile adds nothing. Answers the messages written.
   * @param {{ id: string, onboarding_step: string | null }} chat
   * @param {string} name the person's name, for their first name
   */
  async function beforeMessage(chat, name, txOptions) {
    if (chat.onboarding_step !== "start") return [];
    const locked = await store.lock(chat.id, txOptions);
    const bot = await scriptOf(locked, txOptions);
    if (!bot || !(await store.moveOnboarding(locked.id, "start", null, txOptions))) return [];
    const back = await returning(bot, txOptions);
    const greeting = greetingFor({
      firstName: firstNameOf(name),
      returning: back,
      homeName: back ? await homeNameOf(txOptions) : "",
      botName: bot.name
    });
    return messages.append(locked.id, [{ ...text({ text: greeting }), authorBotId: String(bot.id) }], txOptions);
  }

  /**
   * The person wrote in a chat at a step of its script (chatTurns.js sendMessage, in its transaction): the Gmail nudge
   * isn't needed any more, and a card waiting for its answer is passed over (the turn marks it inactive), so the script
   * carries on without a rename and without bots offered. Answers what the turn adds.
   * @param {{ id: string, onboarding_step: string | null }} chat
   */
  async function afterMessage(chat, txOptions) {
    const step = chat.onboarding_step;
    if (step === "await-nudge") await store.moveOnboarding(chat.id, step, null, txOptions);
    if (WAITING.has(step)) await store.moveOnboarding(chat.id, step, "about", txOptions);
    return {};
  }

  /**
   * A card of the script answered (chatTurns.js answerChoice, in its transaction, the card's chosen already set): the
   * home's tone is saved as the home's (D-276: its owners', so anyone else is refused) and moves on to say so; what
   * the home is for opens Add bots on the page (`addBots`: "describe" or "teams", null for not now) and moves on to
   * "about". Any other card adds nothing.
   * @param {{ id: string, onboarding_step: string | null, direct_bot_id?: string | null }} chat
   * @param {{ body: { purpose?: string } }} choice
   * @param {string[]} picks
   */
  async function choiceAnswered(chat, choice, picks, txOptions) {
    const purpose = choice?.body?.purpose;
    if (purpose === "home-tone") {
      const tone = toneNamed(picks[0]);
      if (tone) await tones.changeHomeTone(tone, txOptions);
      if (chat.onboarding_step === "home-tone") await store.moveOnboarding(chat.id, "home-tone", "tone-set", txOptions);
      return {};
    }
    if (purpose === "home-for") {
      if (chat.onboarding_step === "home-for") await store.moveOnboarding(chat.id, "home-for", "about", txOptions);
      return { addBots: ADD_BOTS[picks[0]] ?? null };
    }
    return {};
  }

  /**
   * Bots just added together (a team or Add bots' batch, D-105, D-109) introduced in the person's welcome chat, by the
   * main bot, as one message with a [Message] for each (`team`): they open no chats of their own.
   * @param {Array<{ id: string, name: string, color: string, shape: string }>} added
   */
  async function introduce(added, txOptions) {
    const main = await bots.main(txOptions);
    if (!main || !added.length) return null;
    const chat = await store.direct(main.id, txOptions);
    await messages.append(chat.id, [{
      kind: "text",
      role: "bot",
      authorBotId: String(main.id),
      body: {
        text: added.length === 1
          ? `Your home's new bot is here: ${added[0].name}. Start a chat with it whenever you like.`
          : `Your home's new bots are here: ${listInWords(added.map((bot) => bot.name))}. Start a chat with one of them whenever you like.`,
        team: added.map((bot) => ({ botId: String(bot.id), name: bot.name, color: bot.color, shape: cloudShape(bot.shape) }))
      }
    }], txOptions);
    return String(chat.id);
  }

  return Object.freeze({
    welcome,
    advance,
    chooseName,
    beforeMessage,
    afterMessage,
    choiceAnswered,
    introduce
  });
}

/** Pure helpers and data the tests reach directly (rule 64). */
export const __testables = Object.freeze({ pickNameOptions });
