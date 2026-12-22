// Hiring bots by asking (the server's hireTools.js propose_bots): the Hire card under a bot's reply (a message of kind
// "hire") suggests one to three bots, each one of Mercbot's templates (`library`, its slug) or the home's own (`home`,
// its id, suggested in a look of its own), and adds one only when the person presses its Add, through Add bots' own
// route (botsApi.addBots, POST bots/batch). The server doesn't record what was added: the card does, while it's shown,
// and a Mercbot template a bot of the home already follows reads as already here, from the home's bots as they are now.

/**
 * The bot as Add bots' route takes it: a Mercbot template by its slug, a home's own by its id with the name and look the
 * card showed it in.
 * @param {{ library?: string, home?: string, name: string, shape: string, color: string }} bot
 */
export function hireRequest(bot) {
  if (bot.library) return { library: bot.library };
  return { home: String(bot.home), name: bot.name, shape: bot.shape, color: bot.color };
}

/**
 * Where a suggested bot stands: "added" (from this card, now), "here" (a bot of the home follows its template already,
 * or did when the card was made), "away" (one does, but is archived: bringing it back is the way, not another) or
 * "open" (Add).
 * @param {{ key: string, library?: string, tag: string, inHome?: boolean, archivedInHome?: boolean }} bot
 * @param {{ added: Set<string>, bots?: object[] | null }} known what this card added, and the home's bots (null while they load)
 */
export function hireStanding(bot, { added, bots = null }) {
  if (added.has(bot.key)) return "added";
  if (bot.library && bots) {
    const following = bots.filter((each) => each.template?.source === "library" && each.template.tag === bot.tag);
    if (following.some((each) => !each.archivedAt)) return "here";
    if (following.length) return "away";
  }
  if (bot.inHome) return bot.archivedInHome ? "away" : "here";
  return "open";
}

/**
 * The texts a choice card's change shows, each with its label: text going into a bot's knowledge (hireTools.js
 * add_knowledge, a change with nothing before) as "Add to <bot>'s knowledge" and the text alone; any other change as it
 * is (Before) and as it would be (After), "" for none.
 * @param {{ change: { before?: string, after?: string }, action?: { id?: string, args?: { botName?: string } } }} body
 * @returns {Array<{ label: string, text: string }>}
 */
export function changeRows({ change, action }) {
  if (action?.id === "add_knowledge" && !change.before) {
    return [{ label: `Add to ${action.args?.botName || "the bot"}'s knowledge`, text: change.after || "" }];
  }
  return [{ label: "Before", text: change.before || "" }, { label: "After", text: change.after || "" }];
}
