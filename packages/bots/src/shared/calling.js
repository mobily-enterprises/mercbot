// "bots" calls every bot (D-316): a person's message saying it as a word, and calling no bot by name, mention or reply,
// is for every live bot, as <@everyone> is. The server decides who a message is for with it (addressedBots.js), and the
// page shows a sleeping bot with it (asleepNote.js), as both read shared/awake.js.

const BOTS_WORD = /(?<![\p{L}\p{N}_])bots(?![\p{L}\p{N}_])/iu;

/**
 * Whether a person's message says "bots" as a word, in any case, outside a mention (D-316).
 * @param {string} text
 */
export const saysBots = (text) => BOTS_WORD.test(String(text || "").replace(/<@[^>]+>/gu, " "));
