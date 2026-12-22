// Every path that builds a model's input (R12, D-112), in one table: the file, how many of each model call it makes,
// what the model reads there and its reach. tests/server/modelInputPaths.test.js scans the source for model calls and
// fails on a call site that has no row here, or a row whose counts no longer match: a new model call starts here.
//
// Reach is what decides privacy, and the model's reader decides it in one place (records/rowPolicies.js):
// - "reader": it reads through the model's reader for one bot in one chat, so it reaches the chats in
//   `readable_from(chat)` and the home's own things, never another chat because of who asked;
// - "public": made for the whole home (a template draft), it reads as a public chat does: public chats only;
// - "none": it reads no chat, only what its caller hands it (the asker's words, one picture, the bot's instructions).
// Step 2 of D-112 (agent A) moves every "reader" path onto `records.readers.forBot`; the canary
// (tests/server/glassWall.integration.test.js) proves each.
//
// Start is what a provider's prompt cache can share of its requests (D-274): "shared" when every request the path sends
// begins with the shared start, Mercbot's instructions and then the tools every bot's turn has, byte for byte, under its
// key (sharedStartAcrossHomes.integration.test.js renders a reply's real requests, in a person's own chat, an app's chat,
// a room and a routine's run, and warmUp.test.js a warm-up's, against each other); `{ own: "name" }` when its system
// text is fixed, the same in every home, and its calls carry a key of their own (the meter's sendingFixedStart); else
// `{ none: "why" }`, in a few words.

/**
 * The calls the scan counts: each a model call whose input a path builds (one with "/" or ":" is an address's part: a
 * request a provider layer writes itself).
 */
export const MODEL_CALLS = Object.freeze([
  "generateOnce", "generateText", "streamText", "runLoop", "createSummaries", "createGoals", "unsupportedClaims", "chat/completions",
  ":generateContent"
]);

/**
 * @typedef {{ file: string, calls: Readonly<Record<string, number>>, path: string, reads: string, reach: "reader" | "public" | "none", start: "shared" | { own: string } | { none: string } }} ModelInput
 * @type {ReadonlyArray<ModelInput>}
 */
export const MODEL_INPUTS = Object.freeze([
  {
    file: "packages/bots/src/server/botAgent.js",
    calls: { generateOnce: 1, runLoop: 1 },
    path: "A bot's reply in a chat (generateReply, one builder for a chat of one bot or several, the Builder's and an app's " +
      "chat's too), its checks and closing account (jskit's, on the reply's model, which don't send the shared start and " +
      "aren't recorded so); lookAtPicture. A discussion's turn (discussions.js, D-115) is a reply with no tools and no " +
      "reasoning, so it doesn't send the shared start: it sends Mercbot's instructions alone, the same in every home, under " +
      "a fixed start of its own, sendingFixedStart(\"discussion\") (discussionStart.integration.test.js)",
    reads: "the chat's messages and summary, the state note, Knowledge, and every tool result; one picture the turn already has",
    reach: "reader",
    start: "shared"
  },
  {
    file: "packages/bots/src/server/warmUp.js",
    calls: { generateText: 1 },
    path: "Keeping the shared start warm (D-274): a one-token call to each provider bots reply on, for no home, person or bot",
    reads: "the shared start every bot's reply sends (the same instructions and tools) and a fixed note, nothing of any chat or person",
    reach: "none",
    start: "shared"
  },
  {
    file: "packages/bots/src/server/joiningIn.js",
    calls: { generateOnce: 1 },
    path: "Bots joining in when useful (D-115, D-129): each bot's own decision whether to reply to a person's message that doesn't call it, in a chat of several people with the setting on",
    reads: "the chat's latest text messages, clipped, and the deciding bot's name and job, through the chat's own reader",
    reach: "reader",
    start: { own: "joining-in" }
  },
  {
    file: "packages/bots/src/server/botHistory.js",
    calls: { createSummaries: 1 },
    path: "Compaction: a chat's summary between turns, one per chat",
    reads: "the chat's own messages and its earlier summary",
    reach: "reader",
    start: { own: "chat-summary" }
  },
  {
    file: "packages/bots/src/server/chatTurns.js",
    calls: { createGoals: 1, unsupportedClaims: 1 },
    path: "Goal rounds of a bot in a chat (each a bot's reply, botAgent.js), and the claims check after a reply that " +
      "reports actions (jskit's unsupportedClaims, on the reply's model)",
    reads: "the goal and the chat it belongs to, as a reply does; the check, the reply and its tools' record",
    reach: "reader",
    start: { own: "claims-check" }
  },
  {
    file: "packages/bots/src/server/records/BotRecordsFeature.js",
    calls: { createSummaries: 1, createGoals: 1 },
    path: "agent-runtime's summary and goal stores, built for botHistory.js and chatTurns.js",
    reads: "nothing itself: the stores' owners above build the input",
    reach: "reader",
    start: { none: "builds no input itself" }
  },
  {
    file: "packages/bots/src/server/roomsMemory.js",
    calls: { generateOnce: 1 },
    path: "A bot's rooms memory: its digest of the home's public chats it's in (D-113), refreshed in the background",
    reads: "the bot's earlier digest and its public chats' new lines, through the memory's reader (records.readers.forHome)",
    reach: "public",
    start: { own: "rooms-memory" }
  },
  {
    file: "packages/bots/src/server/approvals.js",
    calls: { generateOnce: 1 },
    path: "The approvals rule matcher (recorded as approval_rules)",
    reads: "the action asked for and the asker's own rules in the home",
    reach: "none",
    start: { own: "approval-rules" }
  },
  {
    file: "packages/bots/src/server/appAiWork.js",
    calls: { generateOnce: 1 },
    path: "An app's batch for a bot (D-136): each item's answer, in one session of the batch",
    reads: "the bot's name, template and additions, the app's task, and the texts of the batch's items the script handed it (the last few with their answers)",
    reach: "none",
    start: { own: "app-batch" }
  },
  {
    file: "packages/bots/src/server/botWriting.js",
    calls: { generateOnce: 4 },
    path: "A new bot's greeting and first question, a new home's first hello in Amazing mode (D-322), teaching a skill by " +
      "demonstration (short one-shots, each with its own text), answerAsBot (a copy's template descriptions: Mercbot's " +
      "instructions, then the bot's notes, under its key)",
    reads: "the bot's instructions and the words its caller hands it",
    reach: "none",
    start: { own: "answer-as-bot" }
  },
  {
    file: "packages/bots/src/server/scriptWriter.js",
    calls: { generateOnce: 1 },
    path: "An app script's writing rounds",
    reads: "the app's tables and the bot's request for the script",
    reach: "none",
    start: { own: "script-writer" }
  },
  {
    file: "packages/bots/src/server/templateDrafts.js",
    calls: { generateOnce: 1, generateText: 1 },
    path: "Template drafts from a bot, for the whole home (writeWith), and Add bots' plans (botPlans.js, through wordsWith, under its " +
      "own key, bot-plan)",
    reads: "the bot's instructions, Knowledge and public chats, never a private chat's summary",
    reach: "public",
    start: { own: "template-draft" }
  },
  {
    file: "packages/bots/src/server/handOverNotes.js",
    calls: { generateOnce: 1 },
    path: "Continue with others…: the hand-over note a private chat's bot writes for a new chat (D-114)",
    reads: "the private chat's newest page as people see it (text, a card's one line, attachments by name), never a " +
      "tool result, a routine's prompt or the chat's summary",
    reach: "reader",
    start: { own: "hand-over-note" }
  },
  {
    file: "packages/computer/src/server/stagehandModel.js",
    calls: { "chat/completions": 1 },
    path: "Stagehand's model driving a chat's computer",
    reads: "the page on the computer of the bot in that chat, and the step the bot asked for",
    reach: "none",
    start: { own: "browser-step" }
  },
  {
    file: "packages/account/src/server/providers/gemini.js",
    calls: { ":generateContent": 2 },
    path: "Pictures (make_picture, an app's picture jobs, pictureMaker.js) and reading a contact's photo in the Vault (vaultPhoto.js)",
    reads: "the words and pictures their callers hand them",
    reach: "none",
    start: { none: "pictures" }
  }
]);
