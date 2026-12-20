import { refusalOf } from "@local/account/meter";

// Work refused with what one person has to do first (meter.js refuseWork's `ask`, D-281): met inside a bot's turn, it
// is a card in that chat for that person alone (a choice card of purpose "ask", answered as any card is, after which
// its bot speaks again), the bot is told exactly who has to do what and where, and that person's pages hear of it.

/** A choice card's purpose when it asks a person to do what refused work needs (D-281). */
export const ASK = "ask";

/** A title as it reads inside a sentence: "Agree to …" becomes "agree to …". */
const inSentence = (title) => title.replace(/^\p{Lu}(?!\p{Lu})/u, (letter) => letter.toLowerCase());

/**
 * What a bot's tool is answered when its work is refused with an ask, in fixed words: who has to do what, and that the
 * card is in this chat, the only place to do it.
 * @param {string} name the person the ask is for
 * @param {string} title the ask's title
 */
export const askTold = (name, title) =>
  `Refused: ${name} has to ${inSentence(title)} first. A card for ${name} to do that is in this chat now, and it's the only ` +
  `place to do it: say so, name no other place, and stop here. Once ${name} has done it, you'll be asked to try again.`;

/**
 * The card for `person` (`{ id, name }`), only they can answer it (body.for): its title, body and one button.
 * @param {import("@local/account/meter").WorkAsk} ask
 * @param {{ id: string, name: string }} person
 */
export const askCard = (ask, person) => ({
  kind: "choice",
  role: "bot",
  body: {
    purpose: ASK,
    question: ask.title,
    subline: ask.body,
    options: [ask.actionLabel],
    multi: false,
    chosen: null,
    ask: { code: ask.code },
    for: { id: String(person.id), name: person.name }
  }
});

/** Whether `card` is the ask card for `ask` (the same person and code). */
const sameAsk = (card, ask) => card.kind === "choice" && card.body?.purpose === ASK && card.body.ask?.code === ask.code &&
  String(card.body.for?.id) === String(ask.userId);

/**
 * The person an ask is for, by name (records.chats.names), "the person" when it can't be read.
 * @param {(ids: string[]) => Promise<Map<string, string>>} names
 */
async function personOf(names, ask) {
  const name = await names([String(ask.userId)]).then((found) => found.get(String(ask.userId)), () => null);
  return { id: String(ask.userId), name: name || "the person" };
}

/**
 * A turn's answer to refused work (D-281): for an error that is a refusal with an ask, its card goes with the cards
 * posted after the reply (`after`), once a turn however often it's met, and the tool is answered askTold's words; null
 * for any other error, which the tool answers as before.
 * @param {{ names: (ids: string[]) => Promise<Map<string, string>>, after: object[] }} turn
 */
export function createTurnAsks({ names, after }) {
  return async function asked(error) {
    const ask = refusalOf(error)?.ask;
    if (!ask) return null;
    const person = await personOf(names, ask);
    if (!after.some((card) => sameAsk(card, ask))) after.push(askCard(ask, person));
    return { error: askTold(person.name, ask.title) };
  };
}

/**
 * The card for a refusal's ask that ended a turn before its reply (its own model call refused), for posting at once.
 * @param {(ids: string[]) => Promise<Map<string, string>>} names
 * @param {import("@local/account/meter").WorkAsk} ask
 */
export async function askCardFor(names, ask) {
  return askCard(ask, await personOf(names, ask));
}

/**
 * `cards` without the ask cards the chat already shows open: a person's open card for the same code stays the one
 * (D-281), so a later turn, or another bot's, meeting the same refusal posts no second card. Their pages still hear of
 * the refusal (tellAsked).
 * @param {{ latestMessage: Function }} turns records.turns
 * @param {string} chatId
 * @param {object[]} cards
 * @param {object} options the call's, or its transaction's
 */
export async function withoutOpenAsks(turns, chatId, cards, options) {
  const open = await Promise.all(cards.map((card) => (card.kind === "choice" && card.body?.purpose === ASK
    ? turns.latestMessage(chatId, { openCardFor: String(card.body.for.id), askCode: card.body.ask.code }, options)
    : null)));
  return cards.filter((_card, at) => !open[at]);
}

/**
 * The person an ask card is for hears on their pages that work for them was refused (bot-events "refused", D-281), so
 * a page part that shows why (extensions.js) reads again, as after a refused request (accountApi.js workRefusals).
 * @param {{ publishEach: (topic: string, keys: string[], event: object) => Promise<void> }} notices
 * @param {string} chatId
 * @param {object[]} cards the cards a turn posted
 */
export async function tellAsked(notices, chatId, cards) {
  const people = [...new Set(cards.filter((card) => card.kind === "choice" && card.body?.purpose === ASK).map((card) => String(card.body.for.id)))];
  if (!people.length) return;
  await notices.publishEach("bots", people, { type: "refused", chatId: String(chatId) })
    .catch((error) => console.warn("Telling a person their work was refused failed; they see its card in the chat.", error));
}

/**
 * An ask card in a bot's history (botAgent.js): open, it waits for its person; answered, they did it, so the refused
 * work is tried again.
 * @param {{ question: string, chosen: string | null, for: { name: string } }} body
 */
export function askHistory(body) {
  const name = body.for?.name || "the person";
  return body.chosen
    ? [{ role: "user", content: `(${name} did it on the card: ${body.question}. Try again what was refused.)` }]
    : [{ role: "assistant", content: `(Card for ${name} to ${inSentence(body.question)} shown in this chat, waiting for them: it's the only place to do it.)` }];
}
