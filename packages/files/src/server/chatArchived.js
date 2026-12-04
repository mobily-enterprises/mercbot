// What writing in an archived chat answers (D-101), wherever it is refused: its messages, members and routines (bots),
// its files, and its computer. The chat is read-only until someone unarchives it.
export const CHAT_ARCHIVED = Object.freeze({ status: 409, message: "This chat is archived. Unarchive it to continue.", code: "bots_chat_archived" });
