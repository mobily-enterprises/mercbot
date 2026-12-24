import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { resolveActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { mustManageVault } from "@local/account/manage-vault";
import { ACTIONS, APPROVAL_OPTIONS, EMAIL_ADDRESS } from "./botActions.js";
import { MAIL } from "./mailTools.js";
import { saveLogin } from "./vaultLogins.js";
import { ConnectedAppError, appBusy, connectedKey, personWords, sendOrSimulate, unanswered } from "./connectedApps.js";
import { sendSednaMessage } from "./sednaActions.js";
import { SednaUncertainError } from "./sednaApi.js";
import { BotsError } from "./botsError.js";
import { askedSeat } from "./chatSeats.js";
import { SHARE_YES, sharedOnCard } from "./fileTools.js";
import { GITHUB_ALWAYS, GITHUB_CARD, GITHUB_NO } from "./githubCommands.js";
import { BUILDING_DONE } from "./building.js";

/** Every email address in a draft's To or Cc, as it's sent to. */
const addresses = (value) => String(value || "").match(new RegExp(EMAIL_ADDRESS.source, "giu")) || [];
/**
 * Who may answer a card (R4): the person it's for (`body.for`), anyone else refused (403). A card that names nobody
 * (the welcome chat's, a bot's first chat's) is answered only in a person's own chat with its bot, by that person: in
 * any other chat nobody may, since nothing says whose it is.
 * @param {{ body: { for?: { id: string, name: string } } }} card
 * @param {{ direct_bot_id?: string | null, direct_user_id?: string | null }} chat the card's chat
 * @param {string} me the caller
 */
export function refuseOthersCard(card, chat, me) {
  if (mayAnswerCard(card, chat, me)) return;
  if (card.body.for) {
    const { name } = card.body.for;
    throw new BotsError(403, `This is waiting for ${name}'s OK.`, { code: "bots_waiting_for_other", params: { name } });
  }
  throw new BotsError(403, "This card isn't yours to answer.", { code: "bots_card_not_yours" });
}

/** Whether `me` may answer `card` in `chat` (refuseOthersCard). */
export function mayAnswerCard(card, chat, me) {
  if (!me) return false;
  if (card.body.for) return String(card.body.for.id) === me;
  return chat?.direct_bot_id != null && String(chat.direct_user_id) === me;
}

/** A draft card answered already, or claimed by a press on another page or server. */
const draftClosed = () => new BotsError(409, "That draft has already been dealt with.", { code: "bots_draft_closed" });

/**
 * A draft's Send that failed, in the words of the person who pressed it (personWords: never the bot's instructions), or
 * the error itself when it isn't the app's refusal. A send with no answer from its app (`app`, which sends it) is said in
 * the app's name, never fetch's own words. One that may have gone all the same (Sedna's, or any app's `unsure`: it
 * didn't answer in time, or had a problem part way) says so and to check before trying again, with its own code, never
 * that it wasn't sent.
 * @param {unknown} thrown
 * @param {string} app
 */
function sendFailed(thrown, app) {
  const error = unanswered(thrown, app, { change: true });
  if (!(error instanceof ConnectedAppError) && !appBusy(error)) return error;
  const unsure = error instanceof SednaUncertainError || error.unsure === true;
  const reason = personWords(error);
  return new BotsError(502, unsure ? reason : `It wasn't sent: ${reason}`, {
    code: unsure ? "bots_draft_send_unsure" : "bots_draft_send_failed",
    params: { reason }
  });
}

/** A draft's Send refused because sending drafts is switched off for its app (`app`, by name) in Connect apps. */
const draftSwitchedOff = (app) =>
  new BotsError(403, `Sending drafts is switched off for ${app} in this home's Connect accounts, so it wasn't sent. An owner or admin can switch it on there.`, {
    code: "bots_draft_send_switched_off",
    params: { app }
  });

/** A draft card waiting again after its Send failed: marked `unsure` while it isn't known whether that try went. */
const pendingAgain = (body, failure) => ({ ...body, status: "pending", ...(failure?.code === "bots_draft_send_unsure" ? { unsure: true } : {}) });

/** The computer's refusals of a fill (computerManager.js fillOnPage), whose words are for the person who filled it in. */
const FILL_REFUSALS = new Set(["computer_page_off_site", "computer_page_moved_on", "computer_page_not_secure"]);

/**
 * A secure form's fill that failed, for the person who filled it in: the computer's refusal as it said it, with what to
 * do; anything else (Playwright's or the network's own words) goes to the log, and the person reads that it went wrong.
 */
function fillFailed(error) {
  const refused = FILL_REFUSALS.has(error?.code);
  if (!refused) console.error("Filling in a secure form failed:", error);
  const message = refused
    ? `It couldn't be filled in. ${error.message} Ask the bot to open its sign-in page again, then try again.`
    : "It couldn't be filled in: something went wrong on the bot's computer. Try again, or ask the bot to open its sign-in page again.";
  return new BotsError(409, message, { code: "bots_form_fill_failed", params: { reason: refused ? error.message : "" } });
}

/** A sentence that starts with its capital. */
const sentence = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * What an approved action's card line says when it didn't work: the bot reads its detail there and tells the person (the
 * line itself shows only its text). An app's or Mercbot's own refusal (its code, or a status below 500) says it as it
 * is; a change whose app didn't answer is said in the app's words, never fetch's, and one the app may have made all the
 * same (`unsure`) never says it didn't happen. Anything else is Mercbot's failure, logged here, and only said to be one.
 * @param {unknown} thrown
 * @param {string} actionId the approved action's
 */
function whyItFailed(thrown, actionId) {
  const error = /** @type {any} */ (unanswered(thrown, actionId === "use_web_page" ? "the bot's computer" : "the app", { change: true }));
  if (error?.unsure) return { text: "It isn't known whether that was done", detail: sentence(error.message) };
  const status = Number(error?.statusCode ?? error?.status);
  const owned = Number.isInteger(error?.statusCode) && typeof error?.code === "string";
  if (error instanceof ConnectedAppError || appBusy(error) || owned || (status >= 400 && status < 500)) {
    return { text: "That didn't work", detail: `That didn't work: ${error.message}` };
  }
  console.error("An approved action failed:", thrown);
  return {
    text: "That didn't work",
    detail: "That didn't work: something went wrong on Mercbot's side, so nothing more was done. Say so plainly, and offer to try again."
  };
}

/**
 * A person's answers on the cards a bot posts in a chat (D-46, R4): a question or approval, a hand-over, a secure
 * form, a draft and a share (D13), and a request cancelled from its card. A card is answered only by the person its
 * bot worked for (`body.for`): anyone else is refused (403), whatever chat it's in. The card's bot acts for that person
 * in that chat, on the chat's computer. Every method takes the call's options last: the person and the home are its
 * context.
 * @param {object} dependencies
 * @param {import("./types.js").BotRecords} dependencies.records mercbot.bots.records
 * @param {import("@local/account/server/types").Account} dependencies.account mercbot.account, where saved logins go
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {import("@local/computer/server/types").Computer} dependencies.computer
 * @param {import("@local/integrations/server/types").Integrations} dependencies.integrations
 * @param {import("./types.js").BotRequests} dependencies.requests
 * @param {import("@local/files/server/types").Files} dependencies.files the chat's files, which an approved action or a
 *   Sedna draft's Send attaches
 * @param {import("./chatSeats.js").ChatSeats} dependencies.seats
 * @param {{ get: (chatId: string, options: object) => Promise<{ chat: object }> }} dependencies.chats chatMembers, for the chat's row
 * @param {{ choiceAnswered: (chat: object, choice: object, picks: string[], txOptions: object) => Promise<object> }} dependencies.onboarding
 *   the welcome chat's steps (B), told of an answer in a chat with an onboarding step
 * @param {(chatId: string, brief: { botId: string, by: string, userId: string }, options: object) => void} dependencies.answerBrief
 *   the bot a room's brief is for answers it there (botReplies.js), once start_room made the room (D-122)
 * @param {import("@local/apps/server/types").Apps} dependencies.apps the home's tables, which table_extend and
 *   table_field_add change once approved (D-130)
 * @param {{ archiveBot: Function, addKnowledge: Function } | undefined} dependencies.botChanges Classic's bot changes
 *   (botArchive.js, botKnowledge.js), which archive_bot's and add_knowledge's cards make once approved (hireTools.js)
 */
export function createBotCards({
  records, account, env, computer, integrations, requests, files, seats, chats, onboarding, answerBrief, apps, botChanges
}) {
  const { messages, work } = records;
  const chatOf = async (chatId, options) => (await chats.get(String(chatId), options)).chat;
  const placeOf = (seat) => files.store.placeFor({
    homeId: seat.workspace_id,
    chatId: seat.chat_id,
    chatKind: seat.chat.kind,
    botId: seat.id
  });

  /** The caller, who answers a card in `chat` only when it's theirs (R4, refuseOthersCard). */
  function answerer(card, chat, options) {
    // The person's own request (a card's button), or the bot's turn for the person it works for, who said it in words
    // (send_draft): that turn's model reader names them (records.readers.of), never an id a client sent.
    const me = String(resolveActorId(options.context) ?? records.readers.of(options.context)?.askerId ?? "");
    refuseOthersCard(card, chat, me);
    return me;
  }

  /**
   * The card's bot in its chat, working for the person answering: an asked bot not in the chat still names the bot that
   * asked it in what it posts after the answer, as its card does (askedSeat).
   */
  async function seatFor(chatId, card, me, options) {
    const seat = card.author_bot_id ? await seats.seatIn(chatId, card.author_bot_id, me, options) : null;
    if (!seat) throw new BotsError(409, "That card's bot isn't here any more.", { code: "bots_card_closed" });
    return askedSeat(seat, card.body?.askedBy);
  }

  /** What the card's bot posts after an answer, and the chat's people hear of it. */
  async function posted(seat, lines, options) {
    const appended = lines.length ? await seats.say(seat, lines, options) : [];
    await seats.tell(seat.chat_id, { type: "messages" }, options);
    return appended;
  }

  /**
   * The repository a GitHub card's yes is for (D-128): the one the bot asked for, or another of the person's that they
   * chose on the card, as their own GitHub sees it now (never as the page says), or 409 when it doesn't reach it.
   */
  async function chosenRepository(chatId, messageId, wanted, options) {
    if (!wanted) return null;
    const card = await messages.messageIn(String(chatId), String(messageId), options);
    if (!card || card.kind !== "choice" || card.body.purpose !== GITHUB_CARD || wanted === card.body.repository?.fullName) return null;
    answerer(card, await records.chats.get(String(chatId), options), options);
    const found = await integrations.connections.github.repository(options, String(wanted));
    if (!found) {
      throw new BotsError(409, `Mercbot's GitHub App doesn't reach ${wanted} with your GitHub.`, { code: "bots_github_repository_unreached", params: { repository: String(wanted) } });
    }
    const { id, fullName, write } = found.repository;
    return { id, fullName, write, private: Boolean(found.repository.private) };
  }

  /**
   * Answering a question card: one pick, or several for multi-select. No message bubble. The card is claimed in a short
   * transaction; an approved action then runs outside it, because it may take a while on the chat's computer and must
   * never hold the chat's rows locked. The welcome chat's cards (B's onboarding) move its steps on, and may answer
   * `addBots`. A GitHub card's yes (D-128) is kept in the same transaction: the bot may use that repository in its
   * commands, for this task or always, for the person answering, who is the one it's for; `answer` may name another of
   * their repositories they chose on the card (`{ selected, repository }`).
   */
  async function answerChoice(chatId, messageId, answer, options) {
    const { selected, repository: wanted = null } = Array.isArray(answer) || answer == null ? { selected: answer } : answer;
    const answering = (work) => retryLostInsertRace(options, () => records.chats.withTransaction(options, work));
    // Another repository chosen on the card is checked with the person's own GitHub before anything is locked.
    const other = await chosenRepository(chatId, messageId, wanted, options);
    const { chat, choice, picks, updated, extra } = await answering(async (txOptions) => {
      const chat = await records.chats.lock(String(chatId), txOptions, { writing: true });
      const choice = await messages.lockMessageIn(chat.id, String(messageId), txOptions, { kind: "choice" });
      if (!choice || choice.body.chosen || choice.body.inactive || choice.body.purpose === "bot-name") {
        throw new BotsError(409, "That question isn't open any more.", { code: "bots_question_closed" });
      }
      answerer(choice, chat, txOptions);
      const picks = [...new Set((Array.isArray(selected) ? selected : []).map(String))].filter((pick) =>
        choice.body.options.includes(pick));
      if (!picks.length || (!choice.body.multi && picks.length !== 1)) {
        throw new BotsError(400, "Choose an option first.", { code: "bots_choice_missing" });
      }
      const repository = choice.body.purpose === GITHUB_CARD ? other || choice.body.repository : null;
      const updated = await messages.setBody(choice.id, {
        ...choice.body,
        chosen: choice.body.multi ? picks : picks[0],
        ...(repository ? { repository, question: choice.body.question.replace(choice.body.repository.fullName, repository.fullName) } : {})
      }, txOptions);
      if (repository && picks[0] !== GITHUB_NO) {
        const seat = await seatFor(chat.id, choice, answerer(choice, chat, txOptions), txOptions);
        const always = picks[0] === GITHUB_ALWAYS;
        // Just this task is the bot's seat in this chat: one that left it has none.
        if (!always && !seat.chat_bot_id) throw new BotsError(409, "That card's bot isn't here any more.", { code: "bots_card_closed" });
        await records.githubRepos.allow({ botId: seat.id, chatBotId: seat.chat_bot_id, repository, always }, txOptions);
      }
      // "Yes, we're done" on the card after a publish: the chat stops making the app (D-324, building.js).
      if (choice.body.purpose === BUILDING_DONE.purpose && picks[0] === BUILDING_DONE.yes) {
        await records.chats.markBuilding(chat.id, null, txOptions);
      }
      const extra = chat.onboarding_step && choice.body.purpose
        ? await onboarding.choiceAnswered(chat, choice, picks, txOptions)
        : {};
      return { chat, choice, picks, updated, extra: extra || {} };
    });
    const results = [];
    let answered = updated;
    const approved = choice.body.purpose === "approval" && picks[0] === APPROVAL_OPTIONS[0] && ACTIONS[choice.body.action?.id];
    const shared = choice.body.purpose === "share-file" && picks[0] === SHARE_YES && choice.body.share;
    if (approved || shared) {
      const me = answerer(choice, chat, options);
      const seat = await seatFor(chat.id, choice, me, options);
      const place = placeOf(seat);
      let outcome;
      try {
        // Connect apps' per-app switches as they are at the yes, not as they were when the card was made: an action an
        // owner or admin switched off for an app since isn't run in that app's accounts (connectedApps.js `skip`).
        const skip = approved ? (await integrations.toolSwitches(options)).skip[choice.body.action.id] ?? [] : [];
        outcome = approved
          ? await ACTIONS[choice.body.action.id].run(
            {
              call: options,
              skip,
              // A send or change, at the yes: an account its connector has kept for themselves since the card was made
              // isn't used for anyone else (connectedApps.js `changes`).
              changes: true,
              env,
              work,
              bots: records.bots,
              // The home's common knowledge (D-113): share_common_knowledge writes its entry from this card.
              commonKnowledge: records.commonKnowledge,
              cardId: String(choice.id),
              computer,
              integrations,
              userId: me,
              botId: seat.id,
              chatId: seat.chat_id,
              chatBotId: seat.chat_bot_id,
              computerId: String(seat.chat_id),
              files,
              place,
              // Rooms (chatMembers.js): start_room makes one as the person who said yes (D-122), and the bot its brief is
              // for answers it there.
              chats,
              answerBrief,
              // A bot archived, or given knowledge, as the person who said yes (manage's cards, hireTools.js).
              botChanges,
              // The home's tables (D-130): table_extend and table_field_add change them from this card.
              apps,
              // Everyone who can open the card's chat, whose reads the action's records keep to (D-112).
              chatReaders: () => records.directory.chatReaders(seat.chat_id, options),
              // A command a rule stopped (D-311): its repository's key as the turn would get it, and its tables as the bot.
              githubRepos: records.githubRepos,
              directory: records.directory
            },
            choice.body.action.args
          )
          // A share's Yes says so, and a page made from it comes with its card to open it (sharedOnCard).
          : { said: await sharedOnCard(files, place, choice.body) };
      } catch (error) {
        // Why, for the bot to tell whoever said yes: a person holding the chat's computer (D16) is named, so they know to
        // wait for them.
        outcome = { kind: "event", role: "system", body: whyItFailed(error, approved ? choice.body.action.id : "") };
      }
      // What the card itself shows once done (start_room's room, to open from it, D-122) goes on the card.
      const { result: _result, card: done = null, said = null, ...message } = outcome;
      if (done) answered = await messages.setBody(choice.id, { ...updated.body, done }, options);
      results.push(...await seats.say(seat, said ?? [message], options));
    }
    // A web step's approval held the computer awake on its page (D-187): answered, it sleeps when idle again, unless a
    // hand-over still waits on it.
    if (choice.body.purpose === "approval" && choice.body.action?.id === "use_web_page") {
      const seat = await seatFor(chat.id, choice, answerer(choice, chat, options), options);
      if (seat.chat_bot_id && !seat.waiting_task) {
        computer.hold(String(seat.chat_id), false).catch((error) => console.warn("Letting the bot's computer sleep again failed.", error));
      }
    }
    // An approval asked during a request (D-46): the bot carries on with it either way.
    if (choice.body.purpose === "approval" && choice.body.requestId) await requests.approvalAnswered(choice.body.requestId, options);
    await seats.tell(chat.id, { type: "messages" }, options);
    return { messages: [answered, ...results], chat: await chatOf(chat.id, options), ...extra };
  }

  /** The person finishes or skips a handover on the chat's computer. */
  async function settleHandover(chatId, messageId, outcome, options) {
    const status = outcome === "skipped" ? "skipped" : "done";
    // The card, the waiting state and any acknowledgement change together (D-14).
    const { seat, changed } = await records.chats.withTransaction(options, async (txOptions) => {
      const chat = await records.chats.lock(String(chatId), txOptions, { writing: true });
      const message = await messages.lockMessageIn(chat.id, String(messageId), txOptions);
      if (!message || message.kind !== "handover" || message.body.status !== "pending") {
        throw new BotsError(409, "That's already been dealt with.", { code: "bots_card_closed" });
      }
      const me = answerer(message, chat, txOptions);
      const seat = await seatFor(chat.id, message, me, txOptions);
      const updated = await messages.setBody(message.id, { ...message.body, status }, txOptions);
      // A skip gets a set acknowledgement; "done" goes back to the bot to check the page.
      const acknowledged = status === "skipped"
        ? await seats.say(seat, [{
          kind: "text",
          role: "bot",
          body: {
            text:
              `No problem, I've left that: "${message.body.task}" isn't done. The page is still ` +
              `open on my computer, so just ask whenever you want to pick it up again.`
          }
        }], txOptions)
        : [];
      if (seat.chat_bot_id) await records.chats.updateChatBot(seat.chat_bot_id, { waiting_task: null }, txOptions);
      return { seat, changed: [updated, ...acknowledged] };
    });
    if (seat.chat_bot_id) {
      computer
        .hold(String(seat.chat_id), false)
        .catch((error) => console.warn("Letting the bot's computer sleep again failed; it sleeps when idle.", error));
    }
    await seats.tell(seat.chat_id, { type: "messages" }, options);
    return { messages: changed, chat: await chatOf(seat.chat_id, options) };
  }

  /**
   * The person's answer on a secure form: their login or code is typed straight into the bot's page on the chat's
   * computer and, if they ticked the box, saved to the home's vault; the bot never sees it. What it signs in to is the
   * chat's (D14), which the chat is told in one line once the site accepts it (bug 60). Closing the form means no.
   * Either way the card is settled, and the page asks the bot to carry on.
   */
  async function settleSecureForm(chatId, messageId, input = {}, options) {
    const formClosed = () => new BotsError(409, "That form has already been dealt with.", { code: "bots_form_closed" });
    const message = await messages.messageIn(String(chatId), String(messageId), options);
    if (!message || message.kind !== "secure_form" || message.body.status !== "pending") throw formClosed();
    const me = answerer(message, await records.chats.get(String(chatId), options), options);
    const seat = await seatFor(String(chatId), message, me, options);
    let body = { ...message.body, status: "closed" };
    if (input.action === "submit") {
      const values = message.body.form === "code"
        ? { code: String(input.code || "").slice(0, 64) }
        : { username: String(input.username || "").slice(0, 200), password: String(input.password || "").slice(0, 500) };
      if (!values.code && !values.password) throw new BotsError(400, "Fill in the form first.", { code: "bots_form_empty" });
      // Claimed first, so a second press (or another server) can't type it into the page again; a fill that fails
      // opens the form again.
      if (!(await messages.claimBody(message.id, "pending", { ...message.body, status: "filling" }, options))) throw formClosed();
      const reopen = () => messages.setBody(message.id, message.body, options);
      let result;
      try {
        result = await computer.fill(String(seat.chat_id), { site: message.body.site, url: message.body.url, ...values });
      } catch (error) {
        await reopen();
        throw fillFailed(error);
      }
      if (!result.filled.length) {
        await reopen();
        throw new BotsError(409, "The bot's page has no form to fill in right now.", { code: "bots_form_missing" });
      }
      // Only the home's owners and admins save to its Vault (D-263); the account refuses anyone else, and the login is
      // still typed in. A save that fails otherwise (no Vault on this server, its database down) is logged, without the
      // login, and the login is typed in all the same.
      const saved = input.save && message.body.form === "login"
        ? await saveLogin(account, message.body.site, values.username, values.password, options).catch((error) => {
          if (error?.code !== "account_vault_manage_forbidden") {
            console.warn(`The login typed in on ${message.body.site} wasn't saved to the Vault: ${error?.message || error}`);
          }
          return null;
        })
        : null;
      // Typed in only: the bot's next turn tells the chat its computer signed in once a page shows the site accepted it
      // (signInCodes.js signInsWaiting, bug 60), from the page it went into, `typedAt`.
      body = { ...message.body, status: "submitted", filled: result.filled, typedAt: result.url || "", ...(saved ? { vaultItem: saved.label } : {}) };
    }
    // Closing claims the form as it closes it; a submitted one was claimed before it was filled.
    if (input.action !== "submit" && !(await messages.claimBody(message.id, "pending", body, options))) throw formClosed();
    const settled = await messages.setBody(message.id, body, options);
    await seats.tell(seat.chat_id, { type: "messages" }, options);
    return { messages: [settled], chat: await chatOf(seat.chat_id, options) };
  }

  /**
   * An item added from a Vault card that asked for it (D-263): by one of the home's owners or admins, in a chat they can
   * open. Who may change the Vault is checked before the card is touched, so anyone else's press never holds it; then
   * the card is claimed, so two presses add it once, and a failed add leaves it asking. The card then shows the item;
   * no bot turn starts.
   */
  async function settleVaultCard(chatId, messageId, input = {}, options) {
    const closed = () => new BotsError(409, "That card has already been dealt with.", { code: "bots_vault_card_closed" });
    await chatOf(chatId, options);
    mustManageVault(options?.context);
    const message = await messages.messageIn(String(chatId), String(messageId), options, { kind: "vault_item" });
    if (!message || message.body.status !== "asking") throw closed();
    if (!(await messages.claimBody(message.id, "asking", { ...message.body, status: "adding" }, options))) throw closed();
    let added;
    try {
      added = await account.addVaultItem({ kind: message.body.kind, data: input.data || {} }, options);
    } catch (error) {
      await messages.setBody(message.id, message.body, options);
      throw error;
    }
    const settled = await messages.setBody(message.id, { ...message.body, itemId: added.item.id, label: added.item.label, status: "added" }, options);
    await seats.tell(String(chatId), { type: "messages" }, options);
    return { messages: [settled], item: added.item };
  }

  /**
   * The person's answer on a draft card: Send (with any edits) or Discard. After Send, the page asks the bot to send
   * exactly the card's text; Discard sends nothing. A mail goes from what the home connected, for the person the draft
   * was written for (R4).
   */
  async function settleDraft(chatId, messageId, input = {}, options) {
    const message = await messages.messageIn(String(chatId), String(messageId), options, { kind: "draft" });
    if (!message || message.body.status !== "pending") throw draftClosed();
    const me = answerer(message, await records.chats.get(String(chatId), options), options);
    const seat = await seatFor(String(chatId), message, me, options);
    const send = input.action === "send";
    const text = send ? String(input.text ?? message.body.text).trim().slice(0, 8000) : message.body.text;
    if (send && !text) throw new BotsError(400, "The draft is empty.", { code: "bots_draft_empty" });
    const subject = send && input.subject !== undefined ? String(input.subject).trim().slice(0, 200) : message.body.subject;
    /** To and Cc can be edited on the card too. */
    const edited = (field) => (send && input[field] !== undefined ? String(input[field]).trim().slice(0, 400) : message.body[field]);
    // Whether an earlier try may have gone is said by this one's outcome alone.
    const { unsure: _earlierTry, ...card } = message.body;
    const body = {
      ...card,
      text,
      ...(subject ? { subject } : {}),
      to: edited("to"),
      ...(edited("cc") ? { cc: edited("cc") } : {})
    };
    const done = async (changed) => {
      await posted(seat, [], options);
      return { messages: changed, chat: await chatOf(seat.chat_id, options) };
    };
    // A Sedna message goes out as the person's own Sedna user from their team (D-94), in a live copy; a test copy logs it.
    if (send && message.body.sedna) return done(await sendSednaCard(seat, message, body, options));
    // An email from a connected mailbox goes straight out from it (D-31), in a live copy; a test
    // copy logs it instead and marks the card sent (D-69). Anything else is sent by the bot on its
    // computer once it hears about the Send.
    if (send && message.body.from) {
      const to = addresses(body.to);
      if (!to.length) {
        throw new BotsError(400, "This draft has no email address to send to. Ask the bot to add one.", {
          code: "bots_draft_recipient_missing"
        });
      }
      // Claimed first, so a second press (or another server) can't send it twice.
      if (!(await messages.claimBody(message.id, "pending", { ...body, status: "sending" }, options))) throw draftClosed();
      let app = message.body.via || "The mailbox";
      try {
        // The mailbox it comes from, named by its app and address ("Gmail pat@example.com"), so one address connected in
        // two mail apps sends from the draft's own (2026-12-06); disconnected since the bot wrote it, said by its address.
        const mailbox = message.body.via ? `${message.body.via} ${message.body.from}` : message.body.from;
        const [entry, switches] = await Promise.all([
          // A send: a mailbox its connector keeps for themselves sends only for them (connectedApps.js), said in its words.
          connectedKey({ integrations, call: options, changes: true }, Object.keys(MAIL), "email", mailbox).catch((error) => {
            if (!(error instanceof ConnectedAppError)) throw error;
            if (error.kept) throw new BotsError(409, error.message, { code: "bots_draft_mailbox_kept" });
            throw new BotsError(409, `${message.body.from} isn't connected any more, so it wasn't sent. Connect it again in Connect accounts, then press Send.`, {
              code: "bots_draft_mailbox_gone",
              params: { from: message.body.from }
            });
          }),
          integrations.toolSwitches(options)
        ]);
        app = entry.app;
        // Connect apps' switch for sending drafts as it is at Send, not as it was when the bot wrote the draft.
        if ((switches.skip.send_draft ?? []).includes(entry.pluginId)) throw draftSwitchedOff(entry.app);
        const cc = addresses(body.cc);
        await sendOrSimulate(
          { env },
          {
            kind: "email",
            summary: `the email "${subject || "(no subject)"}" from ${entry.account} to ${to.join(", ")}`,
            details: { from: entry.account, to, cc }
          },
          () => MAIL[entry.pluginId].sendEmail(entry.key, { to, cc, subject: subject || "", text, inReplyTo: message.body.inReplyTo })
        );
      } catch (error) {
        const failure = sendFailed(error, app);
        await messages.setBody(message.id, pendingAgain(body, failure), options);
        throw failure;
      }
      return done([await messages.setBody(message.id, { ...body, status: "sent", sentAt: new Date().toISOString() }, options)]);
    }
    // Claimed as it's settled, so of two presses (or two servers) only one sends or discards it.
    const settled = { ...body, status: send ? "send" : "discarded" };
    if (!(await messages.claimBody(message.id, "pending", settled, options))) throw draftClosed();
    return done([await messages.setBody(message.id, settled, options)]);
  }

  /**
   * Send on a Sedna draft card (D-94): the press is the person's approval. Claimed first, so a second press (or another
   * server) can't send it twice, then sent as the person's own Sedna user from the card's team, in any chat (D14); a
   * reply quotes the answered message, read again in their teams. A failure puts the card back with what happened; one
   * where it isn't known whether it went says to check Sedna first, and nothing tries again by itself.
   */
  async function sendSednaCard(seat, message, body, options) {
    if (!addresses(body.to).length) {
      throw new BotsError(400, "This draft has no email address to send to. Ask the bot to add one.", { code: "bots_draft_recipient_missing" });
    }
    // Connect apps' switch for Sedna's drafts as it is at Send, as an email draft's is: refused before the card is
    // claimed, so it waits to be sent once it's on again.
    if (((await integrations.toolSwitches(options)).skip.sedna_draft ?? []).includes("sedna")) throw draftSwitchedOff("Sedna");
    if (!(await messages.claimBody(message.id, "pending", { ...body, status: "sending" }, options))) throw draftClosed();
    let sent;
    try {
      sent = await sendSednaMessage(
        { call: options, env, integrations, files, place: placeOf(seat) },
        {
          team: body.sedna.team?.id,
          to: body.to,
          cc: body.cc,
          subject: body.subject ?? "",
          text: body.text,
          replyTo: body.sedna.replyTo,
          files: body.sedna.files
        }
      );
    } catch (error) {
      const failure = sendFailed(error, "Sedna");
      await messages.setBody(message.id, pendingAgain(body, failure), options);
      throw failure;
    }
    const done = await messages.setBody(message.id, {
      ...body,
      status: "sent",
      sentAt: new Date().toISOString(),
      ...(sent.result?.simulated ? { simulated: true } : {})
    }, options);
    // The event line says what went where, as an approved action's does.
    const { result: _result, ...line } = sent;
    return [done, ...await seats.say(seat, [line], options)];
  }

  /** The person cancels a request from its card (D-46). */
  async function cancelRequest(requestId, options) {
    const request = await requests.cancel(requestId, options);
    if (!request) throw new BotsError(404, "That request isn't yours.", { code: "bots_request_not_found" });
    return { status: request.status };
  }

  return Object.freeze({
    answerChoice,
    settleHandover,
    settleSecureForm,
    settleVaultCard,
    settleDraft,
    cancelRequest
  });
}
