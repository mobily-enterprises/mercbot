import assert from "node:assert/strict";
import test from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { appWaiting } from "../../packages/account/src/server/appWaits.js";
import { LINE_WORDS, createStepLine, stepWords, waitedFor } from "../../packages/bots/src/server/stepLine.js";

// A bot's status line (R9) says the step its run is on in words made from the step itself, the tool and what it works
// on, never from a model: each change told once, in order; a long step says how long it has waited; nothing is said
// once the turn is over. stepLine.js's clock is moved by the test.

/** A line whose `show` records what it said, and resolves each saying when the test lets it (`release`), or at once. */
function recorded(context, { held = false, blank } = {}) {
  const clock = moduleClock(context, "stepLine.js");
  const said = [];
  const waiting = [];
  const line = createStepLine((words) => {
    said.push(words);
    return held ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve();
  }, blank ? { blank } : {});
  return { clock, said, waiting, line };
}

/** Every promise already settled has run its callbacks. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** A tool that runs until the test ends it (`finish`), as a page that takes long to open does. */
function slowTool() {
  const calls = [];
  return {
    calls,
    tool: { description: "slow", execute: (input) => new Promise((resolve) => calls.push({ input, finish: resolve })) }
  };
}

test("each tool's step names what it works on, from its input, and what comes after it", () => {
  assert.deepEqual(stepWords("openWebPage", { url: "https://www.facebook.com/groups/festival" }), {
    doing: "Opening facebook.com…",
    waiting: "Still waiting for facebook.com to open",
    after: "Reading the page…"
  });
  assert.equal(stepWords("openWebPage", { url: "not an address at all" }).doing, "Opening a page…");
  assert.equal(stepWords("startSignIn", { address: "accounts.google.com/signin" }).doing, "Opening the sign-in on accounts.google.com…");
  assert.equal(stepWords("useWebPage", { instruction: "Type hunter2 in the password box" }, { site: "facebook.com" }).doing, "Working on facebook.com…",
    "the page's site, never the instruction, which may hold a password");
  assert.equal(stepWords("useWebPage", { instruction: "Click Next" }).doing, "Working on the page…");
  assert.equal(stepWords("signInWithSavedLogin", { site: "https://www.github.com/login" }).doing, "Signing in to github.com…");
  assert.equal(stepWords("readFile", { path: "/home/bot/files/report.pdf" }).doing, "Reading report.pdf…");
  assert.equal(stepWords("runCommand", { command: "rm -rf /tmp/secret" }).doing, "Running a command…", "never the command itself");
  assert.equal(stepWords("sednaAssign", {}).doing, "Working in Sedna…");
  assert.equal(stepWords("lookUpTrains", {}).doing, "Using look up trains…");
});

test("Mercbot's own tools say what they do in the person's words, never the tool's name", () => {
  const doing = (tool) => stepWords(tool, {}).doing;
  assert.deepEqual(
    ["dataQuery", "dataTables", "dataExport", "dataCreate", "dataUpdate", "dataChangeMany", "dataMarkObsolete", "dataImport"].map(doing),
    ["Looking in the home's tables…", "Looking in the home's tables…", "Exporting from the home's tables…", "Updating the home's tables…",
      "Updating the home's tables…", "Updating the home's tables…", "Updating the home's tables…", "Updating the home's tables…"]
  );
  assert.deepEqual(["tableEnsure", "tableCreate", "tableExtend", "tableFieldAdd", "fieldRename", "fieldFormula"].map(doing),
    Array(6).fill("Changing a table…"));
  assert.deepEqual(["createRoutine", "updateRoutine"].map(doing), ["Setting up a routine…", "Changing a routine…"]);
  assert.deepEqual(["watchCreate", "watchList", "watchPause"].map(doing), Array(3).fill("Working on a watch…"));
  assert.deepEqual(["viewSave", "viewGet", "viewList"].map(doing), Array(3).fill("Working on a view…"));
  assert.deepEqual(["scriptWrite", "scriptSave", "scriptList", "scriptRemove"].map(doing), Array(4).fill("Working on a script…"));
  assert.deepEqual(["templateCheck", "templateInstall", "templateUpdate"].map(doing), Array(3).fill("Working on an app template…"));
  assert.deepEqual(["startCoding", "checkCoding", "connectCodingAccount"].map(doing), Array(3).fill("Working on the code…"));
  assert.deepEqual(["searchKnowledge", "readKnowledge"].map(doing), Array(2).fill("Looking in what it knows…"));
  assert.equal(doing("shareCommonKnowledge"), "Telling every bot in the home…");
  assert.deepEqual(["recall", "readChat", "readFurtherBack"].map(doing), Array(3).fill("Looking back through its chats…"));
  assert.equal(doing("remember"), "Noting something…");
  assert.equal(doing("forget"), "Forgetting a note…");
  assert.equal(doing("findContact"), "Looking up a contact…");
  assert.equal(doing("suggestConnect"), "Suggesting an app to connect…");
  assert.deepEqual(["useConnectedApp", "connectedAppActions"].map(doing), Array(2).fill("Working in a connected account…"));
  assert.equal(doing("startRoom"), "Setting up a room…");
  assert.equal(doing("changeAdditions"), "Suggesting a change to its additions…");
  assert.equal(doing("sendVoiceMemo"), "Recording a voice memo…");
  assert.equal(doing("nothingNew"), "Nothing new to report…");
  assert.deepEqual(stepWords("runCommand", {}), { doing: "Running a command…", waiting: "Still running a command", after: "Reading what the command said…" });
});

test("the Builder's steps say what it does with the app, never another tool family's words", () => {
  const doing = (tool) => stepWords(tool, {}).doing;
  assert.deepEqual(
    Object.fromEntries(["appsOverview", "appGet", "appCreate", "appSaveDraft", "appSetIcon", "appTry", "appTestSave", "appTestRun", "appDataUpgrade",
      "makeAppInMakingApps", "updateTodos", "keepNotes"].map((tool) => [tool, doing(tool)])),
    {
      appsOverview: "Looking over the home's apps…",
      appGet: "Reading the app…",
      appCreate: "Creating the app…",
      appSaveDraft: "Saving the app's draft…",
      appSetIcon: "Choosing the app's picture…",
      appTry: "Trying the app…",
      appTestSave: "Keeping a test of the app…",
      appTestRun: "Running the app's tests…",
      appDataUpgrade: "Bringing the app's records up to date…",
      makeAppInMakingApps: "Starting the app in Making apps…",
      updateTodos: "Updating its to-do list…",
      keepNotes: "Noting what the job needs…"
    }
  );
  assert.deepEqual(["showDraft", "discardDraft", "mailDrafts"].map(doing), Array(3).fill("Working on the email…"), "an email's draft stays the email's");
});

test("a long step says how long it has waited: in tens of seconds from 20, then in minutes", () => {
  assert.deepEqual([19999, 20000, 29999, 30000, 59999, 60000, 119999, 120000].map(waitedFor), ["10 s", "20 s", "20 s", "30 s", "50 s", "1 min", "1 min", "2 min"]);
});

test("a turn's line walks its steps: thinking, the step, how long it has waited, what comes after, and the reply", async (context) => {
  const { clock, said, line } = recorded(context);
  const { calls, tool } = slowTool();
  const tools = line.wrap({ openWebPage: tool });
  await line.start();
  const opened = tools.openWebPage.execute({ url: "https://facebook.com/" });
  await flush();
  assert.deepEqual(said, [LINE_WORDS.thinking, "Opening facebook.com…"]);
  assert.equal(calls.length, 1, "the tool itself runs once its step is told");

  await clock.advance(10000);
  assert.deepEqual(said.slice(2), [], "nothing new to say in the first 20 seconds");
  await clock.advance(10000);
  await clock.advance(40000);
  await clock.advance(60000);
  assert.deepEqual(said.slice(2), [
    "Still waiting for facebook.com to open (20 s)…",
    "Still waiting for facebook.com to open (30 s)…",
    "Still waiting for facebook.com to open (40 s)…",
    "Still waiting for facebook.com to open (50 s)…",
    "Still waiting for facebook.com to open · 1 min",
    "Still waiting for facebook.com to open · 2 min"
  ], "every 10 seconds while it changes, and once a minute after that, when the line's one time is the turn's");

  calls[0].finish({ title: "Facebook" });
  assert.deepEqual(await opened, { title: "Facebook" }, "the tool's own answer");
  await line.writing();
  await line.stop();
  assert.deepEqual(said.slice(8), ["Reading the page · 2 min", "Writing the reply…"]);
  assert.equal(clock.pending.size, 0, "its clock stopped with the step");
});

test("with steps side by side, the line follows the oldest; each saying is told once, in order, before its step runs, and never holds up a step's answer", async (context) => {
  const { said, waiting, line } = recorded(context, { held: true });
  const first = slowTool();
  const second = slowTool();
  const tools = line.wrap({ openWebPage: first.tool, readFile: second.tool });
  const startedFirst = tools.openWebPage.execute({ url: "https://example.org/a" });
  await flush();
  assert.deepEqual([said, first.calls.length], [["Opening example.org…"], 0], "its words are being told, and the step waits for them");
  const startedSecond = tools.readFile.execute({ path: "notes.txt" });
  await flush();
  waiting.shift()();
  await flush();
  assert.deepEqual(said, ["Opening example.org…"], "the second step, under the first, says nothing new");
  assert.deepEqual([first.calls.length, second.calls.length], [1, 1]);

  first.calls[0].finish("a");
  const firstAnswer = await Promise.race([startedFirst, flush().then(() => "held")]);
  assert.equal(firstAnswer, "a", "the step's answer goes back at once, never held up by the words told after it");
  await flush();
  assert.deepEqual(said, ["Opening example.org…", "Reading notes.txt…"], "the first done, the line follows the one still going");
  waiting.shift()();
  second.calls[0].finish("b");
  await flush();
  waiting.shift()();
  assert.deepEqual(await Promise.all([startedFirst, startedSecond]), ["a", "b"]);
  assert.deepEqual(said, ["Opening example.org…", "Reading notes.txt…", LINE_WORDS.next]);
  assert.equal(waiting.length, 0, "each told once");
});

test("once the turn is over, a step it gave up on says nothing when it ends, and its clock is gone", async (context) => {
  const { clock, said, line } = recorded(context);
  const { calls, tool } = slowTool();
  const tools = line.wrap({ openWebPage: tool });
  const abandoned = tools.openWebPage.execute({ url: "https://facebook.com/" });
  await flush();
  await line.stop();
  await clock.advance(60000);
  calls[0].finish("late");
  assert.equal(await abandoned, "late");
  await line.writing();
  assert.deepEqual(said, ["Opening facebook.com…"], "no wait, no after-words, no reply line once it's over");
  assert.equal(clock.pending.size, 0);
});

test("a saying that fails is logged, and the turn and the next sayings go on", async (context) => {
  moduleClock(context, "stepLine.js");
  const warn = context.mock.method(console, "warn", () => {});
  const said = [];
  const line = createStepLine(async (words) => {
    said.push(words);
    if (said.length === 1) throw new Error("The database is away");
  });
  await line.start();
  await line.writing();
  assert.deepEqual(said, [LINE_WORDS.thinking, LINE_WORDS.writing]);
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments[0]), ["A bot's status line wasn't told: The database is away"]);
});

test("answering a calendar invitation says so, not that the bot talks with another bot", () => {
  assert.equal(stepWords("answerInvitation", {}).doing, "Answering the invitation…");
  assert.equal(stepWords("answerRequest", {}).doing, "Talking with another bot…");
});

// A long think says how long it has been, as a long step does (the person, 1 Dec: the Builder, thinking at its most,
// sat on "Thinking it over…" for minutes with no sign of life).
test("thinking, and thinking after a step, say how long once they've gone on a while", async (context) => {
  const { clock, said, line } = recorded(context);
  await line.start();
  await clock.advance(10000);
  assert.deepEqual(said, [LINE_WORDS.thinking], "nothing new in the first 20 seconds");
  await clock.advance(10000);
  await clock.advance(40000);
  assert.deepEqual(said.slice(1), ["Thinking it over (20 s)…", "Thinking it over (30 s)…", "Thinking it over (40 s)…", "Thinking it over (50 s)…", "Thinking it over · 1 min"]);
  await line.writing();
  await clock.advance(60000);
  assert.equal(said.at(-1), LINE_WORDS.writing, "writing the reply doesn't count");
  await line.stop();
});

test("sorting emails says how, never the label the model wrote for it", () => {
  const doing = (input) => stepWords("organiseEmail", { ids: ["m1", "m2"], ...input }).doing;
  assert.deepEqual(
    ["archive", "bin", "spam", "mark_read", "star", "label", "move"].map((action) => doing({ action, label: "Bank stuff" })),
    ["Archiving emails…", "Moving emails to the bin…", "Marking emails as spam…", "Marking emails as read…", "Starring emails…",
      "Labelling emails…", "Moving emails…"]
  );
  assert.equal(doing({ action: "archive", undo: true }), "Putting emails back…");
});

/** A tool that sorts the emails it's given, done at once, as organise_email answers a sort that went ahead. */
const sorting = { description: "sort", execute: async ({ ids }) => ({ status: "done", result: { ids } }) };
const ids = (count) => Array.from({ length: count }, (_, index) => `msg-${index}`);

// A long turn is one line that changes in place, never a message of its own (the owner, bug 68: tidying an inbox for 11
// minutes showed one unchanging line): it counts what the turn has done, and past a minute says how long it has run.
test("a long turn's line counts what it has done and, past its first minute, how long it has run", async (context) => {
  const { clock, said, line } = recorded(context);
  const tools = line.wrap({ organiseEmail: sorting, searchEmail: { description: "search", execute: async () => ({ messages: [] }) } });
  await line.start();
  await tools.organiseEmail.execute({ action: "archive", ids: ids(25) });
  await flush();
  assert.deepEqual(said, [LINE_WORDS.thinking, "Archiving emails…", "Thinking about what it found · 25 done"]);
  await tools.searchEmail.execute({ query: "in:inbox" });
  await tools.organiseEmail.execute({ action: "archive", ids: ids(25) });
  await flush();
  assert.deepEqual(said.slice(3), ["Searching the email · 25 done", "Thinking about what it found · 25 done", "Archiving emails · 25 done",
    "Thinking about what it found · 50 done"], "a search sorts nothing, and isn't counted");
  await tools.organiseEmail.execute({ action: "archive", ids: ids(1) });
  await clock.advance(60000);
  assert.equal(said.at(-1), "Thinking about what it found · 51 done · 1 min");
  await clock.advance(300000);
  assert.equal(said.at(-1), "Thinking about what it found · 51 done · 6 min", "said again once a minute, in place");
  await line.stop();
});

test("a sort waiting for its person's OK isn't counted as done", async (context) => {
  const { said, line } = recorded(context);
  const tools = line.wrap({ organiseEmail: { description: "sort", execute: async () => ({ status: "waiting for approval" }) } });
  await tools.organiseEmail.execute({ action: "bin", ids: ids(3) });
  await flush();
  assert.deepEqual(said, ["Moving emails to the bin…", LINE_WORDS.next]);
  await line.stop();
});

/** A tool whose request to Gmail waits `ms` for the reason given, as appRequests.js's paced fetch does, then is done. */
const heldBy = (why, ms) => ({
  description: "held",
  execute: async () => {
    appWaiting("Gmail", why, ms);
    return { status: "done", result: { ids: [] } };
  }
});

// The owner, bug 68: when the delay is outside Mercbot the line says so, naming the app, so the person knows it isn't stuck.
test("a step held up by a connected account says so, naming it: the app asking to wait, or the account's Request pace", async (context) => {
  const { said, line } = recorded(context);
  const tools = line.wrap({ organiseEmail: heldBy("busy", 5000), mailLabels: heldBy("pace", 4000), searchEmail: heldBy("pace", 300) });
  await tools.organiseEmail.execute({ action: "archive", ids: ids(1) });
  await tools.mailLabels.execute({ action: "create", name: "Receipts" });
  await tools.searchEmail.execute({ query: "from:bank" });
  await flush();
  assert.deepEqual(said, [
    "Archiving emails…", "Gmail is slowing us down…", LINE_WORDS.next,
    "Working on the email…", "Keeping to your Request pace for Gmail…", LINE_WORDS.next,
    "Searching the email…", LINE_WORDS.next
  ], "a wait under a second isn't worth a change of words");
  await line.stop();
});

// open_on_screen (D-23's Edit on computer, for the bot): its line named the tool ("Using open on screen…").
test("opening a file on the computer's screen names the file, never the tool", () => {
  assert.deepEqual(stepWords("openOnScreen", { path: "/files/chat/homework-notes.docx" }), {
    doing: "Opening homework-notes.docx on its screen…",
    waiting: "Still opening homework-notes.docx on its screen",
    after: LINE_WORDS.next
  });
  assert.equal(stepWords("openOnScreen", {}).doing, "Opening a file on its screen…");
});

// Two turns run side by side on one server, each step waiting on its own app: a wait is told to the step whose work it
// is (appWaits.js keeps the listener with the work, not in the module), never to the step that started last.
test("an app's wait is told to the turn whose step waits, never to another turn running at the same time", async (context) => {
  moduleClock(context, "stepLine.js");
  const [said, other] = [[], []];
  const [line, otherLine] = [createStepLine(async (words) => said.push(words)), createStepLine(async (words) => other.push(words))];
  let letGo = () => {};
  const going = new Promise((resolve) => (letGo = resolve));
  /** A step that waits until the other turn's step has started, then waits on `app`. */
  const waitsOn = (app, before) => ({
    description: "held",
    execute: async () => {
      await before;
      appWaiting(app, "busy", 5000);
      return { status: "done", result: { ids: [] } };
    }
  });
  const mail = line.wrap({ searchEmail: waitsOn("Gmail", going) }).searchEmail.execute({ query: "in:inbox" });
  const calendar = otherLine.wrap({ calendarEvents: waitsOn("Outlook", Promise.resolve()) }).calendarEvents.execute({});
  await calendar;
  letGo();
  await mail;
  await flush();
  assert.deepEqual([said.filter((words) => / is slowing /u.test(words)), other.filter((words) => / is slowing /u.test(words))],
    [["Gmail is slowing us down…"], ["Outlook is slowing us down…"]]);
  await line.stop();
  await otherLine.stop();
});

// The owner, 20 Dec 2026 (bug 86): a running command's line says what it's for, the reason the chat's "Ran a command:"
// line already shows (D-155 amended), cleaned as that line is: the Vault's values blanked (the turn's blanker, which
// botReplies.js passes as `blank`), then cut to run_command's 160 characters.
const VAULT_VALUE = "hunter2-Xq9";
const vaultBlank = async (text) => text.replaceAll(VAULT_VALUE, "•••");

/** What a command's line says while it runs for `why`, and once it has waited 20 s: the first two words it says. */
async function commandLine(context, why, blank = vaultBlank) {
  const { clock, said, line } = recorded(context, { blank });
  const { calls, tool } = slowTool();
  const ran = line.wrap({ runCommand: tool }).runCommand.execute({ why, script: "true" });
  await flush();
  await clock.advance(20000);
  calls[0].finish({ exitCode: 0 });
  await ran;
  await line.stop();
  return said.slice(0, 2);
}

test("a running command's line says what it's for, also once it has waited, and then that the bot reads what it said", async (context) => {
  const { clock, said, line } = recorded(context, { blank: vaultBlank });
  const { calls, tool } = slowTool();
  const ran = line.wrap({ runCommand: tool }).runCommand.execute({ why: "Making a GIF of the first 5 seconds", script: "ffmpeg -i in.mp4 out.gif" });
  await flush();
  await clock.advance(20000);
  await clock.advance(40000);
  calls[0].finish({ exitCode: 0 });
  await ran;
  await flush();
  await line.stop();
  assert.deepEqual(said, [
    "Running a command: Making a GIF of the first 5 seconds…",
    "Still running a command (20 s): Making a GIF of the first 5 seconds…",
    "Still running a command (30 s): Making a GIF of the first 5 seconds…",
    "Still running a command (40 s): Making a GIF of the first 5 seconds…",
    "Still running a command (50 s): Making a GIF of the first 5 seconds…",
    "Still running a command: Making a GIF of the first 5 seconds · 1 min",
    "Reading what the command said · 1 min"
  ]);
});

test("a command's reason shows with the Vault's values blanked, on one line, cut to 160 characters at a word after blanking", async (context) => {
  assert.deepEqual(await commandLine(context, `Signing in to the API with ${VAULT_VALUE}`),
    ["Running a command: Signing in to the API with •••…", "Still running a command (20 s): Signing in to the API with •••…"]);
  assert.deepEqual(await commandLine(context, "  Making the GIF.\n  and resizing it.  "),
    ["Running a command: Making the GIF. and resizing it…", "Still running a command (20 s): Making the GIF. and resizing it…"],
    "spaces and lines run together, and its own full stop gives way to the line's dots");
  const long = `${"x".repeat(150)} ${VAULT_VALUE} and then much more after it`;
  assert.deepEqual(await commandLine(context, long),
    [`Running a command: ${"x".repeat(150)} ••• and…`, `Still running a command (20 s): ${"x".repeat(150)} ••• and…`],
    "a Vault value across the cut is blanked whole, before the cut");
});

test("a command's reason isn't shown when the Vault's values can't be read, nor by a line given no blanker", async (context) => {
  assert.deepEqual(await commandLine(context, `Signing in with ${VAULT_VALUE}`, async () => ""), ["Running a command…", "Still running a command (20 s)…"]);
  assert.deepEqual(await commandLine(context, `Signing in with ${VAULT_VALUE}`, null), ["Running a command…", "Still running a command (20 s)…"]);
});
