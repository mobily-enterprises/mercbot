// A room a bot proposes on a card (start_room, D-122; amazing-journeys.md J16): the person's Go ahead makes it, and its
// card then carries the room (`done.chatId`, botCards.js). In amazing mode the page takes her in at once, as any room is
// gone into (useAmazingShell.js), instead of leaving her the card's Open the room. Only a card seen waiting in the chat
// she's in and done while she's there takes her: one done already when the chat opened takes no one anywhere. Pure, so
// the rule is tested once.

/**
 * Each room proposal in a chat's messages, `{ id, room }`: the room it made, or "" while it waits.
 * @param {Array<{ id: string | number, body?: { action?: { id?: string }, done?: { chatId?: string | number } } }> | null | undefined} messages
 */
export function roomCards(messages) {
  return (messages || [])
    .filter((message) => message.body?.action?.id === "start_room")
    .map((message) => ({ id: String(message.id), room: message.body.done?.chatId == null ? "" : String(message.body.done.chatId) }));
}

/**
 * The room a proposal made since `before` (roomCards of the same chat a moment ago): one that waited then and has its
 * room now; "" for none.
 * @param {Array<{ id: string, room: string }>} before
 * @param {Array<{ id: string, room: string }>} now
 */
export function startedRoom(before, now) {
  const waited = new Set(before.filter((card) => !card.room).map((card) => card.id));
  return now.find((card) => card.room && waited.has(card.id))?.room || "";
}
