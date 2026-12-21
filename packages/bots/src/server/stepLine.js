// The status line of a bot's turn (R9): what it's doing right now, in plain words, on every page of its chat. The words
// come from the run's own steps, the tool each one runs and what it works on ("Opening facebook.com…"), never from the
// model describing its work, but for a command's reason, which the chat's "Ran a command:" line shows too ("Running a
// command: Making a GIF…", D-155 amended 2026-12-20). A step still going after 20 seconds says how long it has waited,
// every 10 seconds ("Still waiting for facebook.com to open (40 s)…"); when it ends, the line says what the bot does with what it brought
// ("Reading the page…"); and once the bot has written its words, "Writing the reply…" until it's posted. A long turn
// stays one line that changes in place, never a message of its own: it counts what the turn has done ("· 50 done") and,
// past its first minute, says how long the turn has run, each minute ("Still waiting for facebook.com to open · 2 min"),
// and a step a connected app holds up names the app ("Gmail is slowing us down…"), so the person knows it isn't stuck.
import { endingAppRequests, hearingAppWaits } from "@local/account/app-waits";
import { hostOf } from "./teaching.js";

/** The line's words outside a tool's step. */
export const LINE_WORDS = Object.freeze({
  thinking: "Thinking it over…",
  writing: "Writing the reply…",
  next: "Thinking about what it found…"
});

const WAITED_MS = 20000;
const TICK_MS = 10000;
const MINUTE_MS = 60000;
// A wait for an app shorter than this isn't worth a change of the line's words.
const SLOWED_MS = 1000;

/** What a step an app holds up says: the app asked to wait (`busy`), or the account's Request pace has its turn later. */
const slowedWords = ({ app, why }) => (why === "busy" ? `${app} is slowing us down…` : `Keeping to your Request pace for ${app}…`);

// Sorting emails, as organise_email's action and undo say: never its label, which the model wrote.
const SORTING_WORDS = Object.freeze({
  archive: "Archiving emails…",
  bin: "Moving emails to the bin…",
  spam: "Marking emails as spam…",
  mark_read: "Marking emails as read…",
  star: "Starring emails…",
  label: "Labelling emails…",
  move: "Moving emails…"
});

/**
 * How many things a step's answer says it did, which the line counts: the emails a sort that went ahead sorted (not one
 * waiting for its person's OK); 0 for anything else.
 */
function doneBy(tool, input, answer) {
  if (tool !== "organiseEmail" || answer?.status !== "done") return 0;
  return (answer.result?.ids || input?.ids || []).length;
}


/** The longest reason run_command takes (commandTools.js), which its line in the chat shows whole. */
export const COMMAND_WHY_MAX = 160;

/**
 * A command's reason as the line shows it, after `commandWhy` blanked the Vault's values out of it: on one line, its own
 * full stop giving way to the line's "…", cut at a word within COMMAND_WHY_MAX; "" for none.
 */
function whyShown(why) {
  const text = String(why || "").replace(/\s+/gu, " ").trim();
  const atWord = text.slice(0, COMMAND_WHY_MAX + 1).replace(/\s+\S*$/u, "");
  const cut = text.length <= COMMAND_WHY_MAX ? text : atWord.length <= COMMAND_WHY_MAX ? atWord : text.slice(0, COMMAND_WHY_MAX);
  return cut.replace(/[\s.…]+$/u, "");
}

/** The last part of a file's path, or "" for none. */
const fileName = (path) => String(path || "").split("/").filter(Boolean).at(-1) || "";

/** "Opening facebook.com…" → "opening facebook.com": a step's words inside a longer line. */
const inLine = (words) => words.replace(/…$/u, "").replace(/^\p{Lu}(?!\p{Lu})/u, (letter) => letter.toLowerCase());

/**
 * What a tool's step says: `doing` while it runs, `waiting` once it has run long (with how long after it), and `after`
 * when it's done. Each tool's words name what it works on where that's in its input and safe to show (a page's site, a
 * file's name, a site signed in to), never what the model wrote for it (an instruction on a page may hold a password),
 * but for run_command's `why`, already blanked (createStepLine), which `about` adds after the words (": Making a GIF").
 * @param {string} tool the tool's key, as the turn's tools name it (openWebPage)
 * @param {object} input what the step was called with
 * @param {{ site: string }} seen what the turn's earlier steps worked on: the site its last page was on
 * @returns {{ doing: string, waiting: string, after: string, about?: string }}
 */
export function stepWords(tool, input, seen = { site: "" }) {
  const site = hostOf(input?.url) || "";
  const on = seen.site || "the page";
  const words = (doing, { waiting = `Still ${inLine(doing)}`, after = LINE_WORDS.next } = {}) => ({ doing, waiting, after });
  switch (tool) {
    case "openWebPage":
      if (input?.newTab) {
        return words(site ? `Opening ${site} in a new tab…` : "Opening a page in a new tab…", { after: "Reading the page…" });
      }
      return site
        ? words(`Opening ${site}…`, { waiting: `Still waiting for ${site} to open`, after: "Reading the page…" })
        : words("Opening a page…", { waiting: "Still waiting for the page to open", after: "Reading the page…" });
    case "browserTabs":
      return input?.action === "switch"
        ? words(`Switching to tab ${Number(input?.tab) || ""}…`.replace(" …", "…"), { after: "Reading the page…" })
        : input?.action === "close"
          ? words("Closing a tab…")
          : words("Looking at its tabs…");
    case "startSignIn":
      return words(`Opening the sign-in${hostOf(input?.address) ? ` on ${hostOf(input.address)}` : ""}…`, { after: "Reading the page…" });
    case "useWebPage":
      if (input?.file) return words(`Uploading ${fileName(input.file) || "a file"} to ${on}…`, { after: "Looking at the page…" });
      return words(input?.text ? `Typing on ${on}…` : `Working on ${on}…`, { after: "Looking at the page…" });
    case "signInWithSavedLogin":
      return words(`Signing in${hostOf(input?.site) ? ` to ${hostOf(input.site)}` : ""}…`, { after: "Looking at the page…" });
    case "fillSignInCode":
      return words("Typing in the sign-in code…", { after: "Looking at the page…" });
    case "openOnScreen":
      return words(`Opening ${fileName(input?.path) || "a file"} on its screen…`);
    case "askForLogin":
    case "askForHelp":
      return words("Asking you for a hand with its screen…");
    case "runCommand": {
      const why = whyShown(input?.why);
      return { ...words("Running a command…", { after: "Reading what the command said…" }), ...(why ? { about: `: ${why}` } : {}) };
    }
    case "checkCommand":
    case "readCommandOutput":
      return words("Checking on its command…", { after: "Reading what the command said…" });
    case "readFile":
      return words(fileName(input?.path) ? `Reading ${fileName(input.path)}…` : "Reading a file…");
    case "makePicture":
      return words("Drawing a picture…");
    case "makeChart":
      return words("Making a chart…");
    case "searchEmail":
      return words("Searching the email…");
    case "readEmail":
      return words("Reading an email…");
    case "sendDraft":
      return words("Sending the email…");
    case "organiseEmail":
      return words(input?.undo ? "Putting emails back…" : SORTING_WORDS[input?.action] || "Sorting emails…");
    default:
      return words(familyWords(tool));
  }
}

/**
 * A tool with no words of its own: its family's, else its own name in words ("lookUpTrains": "Using look up trains…"),
 * which only a tool Mercbot doesn't know (a connected app's own) reaches: every one of Mercbot's has its words here.
 */
function familyWords(tool) {
  const name = String(tool);
  const families = [
    // The home's tables, routines, watches, views, scripts and app templates (D-122, D-130).
    [/^data(?:Query|Tables)$/u, "Looking in the home's tables…"],
    [/^dataExport$/u, "Exporting from the home's tables…"],
    [/^data[A-Z]/u, "Updating the home's tables…"],
    [/^(?:table|field)[A-Z]/u, "Changing a table…"],
    [/^createRoutine$/u, "Setting up a routine…"],
    [/Routine$/u, "Changing a routine…"],
    [/^watch[A-Z]/u, "Working on a watch…"],
    [/^view[A-Z]/u, "Working on a view…"],
    [/^script[A-Z]/u, "Working on a script…"],
    [/^template[A-Z]/u, "Working on an app template…"],
    // The Builder's own steps on an app (D-35), before the families below that share their endings: app_save_draft is
    // the app's draft, never an email's.
    [/^appsOverview$/u, "Looking over the home's apps…"],
    [/^appGet$/u, "Reading the app…"],
    [/^appCreate$/u, "Creating the app…"],
    [/^appSaveDraft$/u, "Saving the app's draft…"],
    [/^appSetIcon$/u, "Choosing the app's picture…"],
    [/^appTry$/u, "Trying the app…"],
    [/^appTestSave$/u, "Keeping a test of the app…"],
    [/^appTestRun$/u, "Running the app's tests…"],
    [/^appDataUpgrade$/u, "Bringing the app's records up to date…"],
    [/^makeAppInMakingApps$/u, "Starting the app in Making apps…"],
    // A job's to-do list and notes (D-48).
    [/^updateTodos$/u, "Updating its to-do list…"],
    [/^keepNotes$/u, "Noting what the job needs…"],
    [/Coding/u, "Working on the code…"],
    // What it knows and remembers (D-107, D-113, D-305).
    [/^shareCommonKnowledge$/u, "Telling every bot in the home…"],
    [/Knowledge$/u, "Looking in what it knows…"],
    [/^(?:recall|readChat|readFurtherBack)$/u, "Looking back through its chats…"],
    // Its own notes (D-305).
    [/^remember$/u, "Noting something…"],
    [/^forget$/u, "Forgetting a note…"],
    [/^findContact$/u, "Looking up a contact…"],
    [/^suggestConnect$/u, "Suggesting an app to connect…"],
    [/^(?:useConnectedApp|connectedAppActions)$/u, "Working in a connected account…"],
    [/^startRoom$/u, "Setting up a room…"],
    [/^changeAdditions$/u, "Suggesting a change to its additions…"],
    [/^sendVoiceMemo$/u, "Recording a voice memo…"],
    [/^nothingNew$/u, "Nothing new to report…"],
    [/^(sedna)/u, "Working in Sedna…"],
    [/^drive|Drive/u, "Working in Google Drive…"],
    [/Calendar|^calendar/u, "Working on the calendar…"],
    [/^github/u, "Looking at GitHub…"],
    [/Email$|^mail|Draft$/u, "Working on the email…"],
    [/File|Files$|^savePage$|^keepPageCopy$/u, "Working on its files…"],
    [/^answerInvitation$/u, "Answering the invitation…"],
    [/Bot$|^answerRequest$/u, "Talking with another bot…"],
    [/Skill$/u, "Looking at its skills…"],
    [/^use(App)$|^app/u, "Working in an app…"],
    [/^ask/u, "Asking you something…"]
  ];
  const family = families.find(([pattern]) => pattern.test(name));
  if (family) return family[1];
  const spaced = name.replace(/([a-z0-9])([A-Z])/gu, "$1 $2").replace(/_/gu, " ").toLowerCase().trim();
  return `Using ${spaced || "a tool"}…`;
}

/** How long a step has waited: "20 s" to "50 s" in tens, then whole minutes. */
export function waitedFor(ms) {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${Math.floor(seconds / 10) * 10} s` : `${Math.floor(seconds / 60)} min`;
}

/**
 * One turn's status line. `show(words)` tells the chat and keeps the words on the run, once per change and in order; a
 * failure to tell is logged, never the turn's. Once the turn has done something it counts (doneBy), or has run a minute,
 * the words lose their "…" and say so after them: "Archiving emails · 50 done · 6 min", the turn's minutes then being
 * the line's one time (a long step or think no longer says its own). `start()` says the bot is thinking, as its turn starts; `wrap(tools)`
 * gives the turn's tools, each of which shows its step; with several running at once (a model can call tools side by
 * side), the line follows the one started first, which on a computer that opens one page at a time is the one under
 * way. `writing()` says the reply is written; `stop()` ends the line with the turn: nothing it says after (a step the
 * turn gave up on that ends later) reaches the chat, whose pages then hear the bot stop.
 * A command's reason shows on its step (D-155 amended 2026-12-20), with the Vault's values blanked by `blank`, as the
 * chat's line for it is (botReplies.js); a line given no `blank`, or whose `blank` answers "" (the Vault's values
 * couldn't be read), shows none.
 * @param {(words: string) => Promise<unknown>} show
 * @param {{ blank?: (text: string) => Promise<string> }} [options]
 */
export function createStepLine(show, { blank = async () => "" } = {}) {
  const running = [];
  const seen = { site: "" };
  const startedAt = performance.now();
  let done = 0;
  let shown = "";
  let telling = Promise.resolve();
  let clock = null;
  let stopped = false;
  // Between steps (thinking, or after one): the words and since when, so a long think says how long, as a step does.
  let idle = null;

  function say(words) {
    if (stopped || !words || words === shown) return telling;
    shown = words;
    telling = telling.then(() => show(words)).catch((error) => console.warn(`A bot's status line wasn't told: ${error?.message || error}`));
    return telling;
  }

  /**
   * `words` as the line says them: with what the turn has done and how long it has run, once it has either; else, once
   * they've gone on `waited` a while, with how long.
   */
  function withNews(words, waited, about = "") {
    const bare = words.replace(/…$/u, "");
    const minutes = Math.floor((performance.now() - startedAt) / MINUTE_MS);
    const news = [done ? `${done} done` : "", minutes ? `${minutes} min` : ""].filter(Boolean);
    if (news.length) return `${bare}${about} · ${news.join(" · ")}`;
    if (waited >= WAITED_MS) return `${bare} (${waitedFor(waited)})${about}…`;
    return about ? `${bare}${about}…` : words;
  }

  /** The words of the step under way: the app holding it up, else its own, which say they're still going once it's long. */
  function current() {
    const [step] = running;
    const waited = performance.now() - step.since;
    if (step.slowed) return withNews(slowedWords(step.slowed), waited);
    return withNews(waited >= WAITED_MS ? step.waiting : step.doing, waited, step.about);
  }

  /** The words between steps. */
  const idleWords = () => withNews(idle.words, performance.now() - idle.since);

  function tick() {
    if (running.length) return say(current());
    if (idle) say(idleWords());
  }

  /** Words between steps, which the clock gives a length once the bot has been at them a while. */
  function between(words) {
    idle = { words, since: performance.now() };
    if (!stopped) clock ??= setInterval(tick, TICK_MS);
    return say(idleWords());
  }

  async function begin(tool, input) {
    const shown = tool === "runCommand" && input?.why ? { ...input, why: await blank(String(input.why)).catch(() => "") } : input;
    const step = { ...stepWords(tool, shown, seen), since: performance.now() };
    if (tool === "openWebPage" || tool === "startSignIn") seen.site = hostOf(input?.url ?? input?.address) || seen.site;
    running.push(step);
    idle = null;
    if (!stopped) clock ??= setInterval(tick, TICK_MS);
    await say(current());
    return step;
  }

  /**
   * An app holds `step` up for `ms` (appWaits.js): the step says so, naming the app, until it ends; the app asking to
   * wait outranks the account's pace.
   */
  function slowedBy(step, app, why, ms) {
    if (ms < SLOWED_MS || step.slowed?.why === "busy") return;
    step.slowed = { app, why };
    if (running[0] === step) say(current());
  }

  function end(step) {
    running.splice(running.indexOf(step), 1);
    if (running.length) return say(current());
    return between(step.after);
  }

  /**
   * The turn's tools, each showing its step on the line while it runs: its words are told before it runs, and its answer
   * goes back at once, the words after it told behind it, in order (a step that made a request another server picks up
   * isn't held up by them). The requests a call sends to connected apps while it runs end with its `abortSignal`, which
   * the turn's Stop aborts, whichever app's tool sends them (appWaits.js).
   */
  function wrap(tools) {
    const shownTools = {};
    for (const [key, tool] of Object.entries(tools)) {
      shownTools[key] = {
        ...tool,
        execute: async (input, options) => {
          const step = await begin(key, input);
          try {
            const heard = (app, why, ms) => slowedBy(step, app, why, ms);
            const answer = await endingAppRequests(options?.abortSignal, () => hearingAppWaits(heard, () => tool.execute(input, options)));
            done += doneBy(key, input, answer);
            return answer;
          } finally {
            end(step);
          }
        }
      };
    }
    return shownTools;
  }

  /** The turn starts: the bot is thinking. */
  function start() {
    return between(LINE_WORDS.thinking);
  }

  /** The reply is written: the line says so until it's posted. */
  function writing() {
    idle = null;
    return say(LINE_WORDS.writing);
  }

  /** The turn is over: the line says nothing more, and its clock stops, once what it was telling is told. */
  function stop() {
    stopped = true;
    clearInterval(clock);
    clock = null;
    return telling;
  }

  return Object.freeze({
    start,
    wrap,
    writing,
    stop
  });
}

/**
 * A turn's `show` (createStepLine): its words kept on the seat's run, when the turn holds it (a person's reply through its
 * hold, so one another server took over keeps nothing), then told to everyone in the chat, every page of each (R9).
 * @param {object} turn
 * @param {import("./chatSeats.js").ChatSeats} turn.seats
 * @param {{ show: (conversationId: string, words: string, at: string) => Promise<unknown> }} turn.runs the chat's runs
 * @param {object} turn.seat
 * @param {{ show: (words: string, at: string) => Promise<unknown> } | null} turn.replyRun a person's reply's hold
 * @param {boolean} turn.routineRun a routine's turn, which doesn't hold its seat's run
 * @param {object} turn.call
 */
export function showOnRun({ seats, runs, seat, replyRun, routineRun, call }) {
  const holdsRun = Boolean(seat.chat_bot_id) && !routineRun;
  return async (words) => {
    const at = new Date().toISOString();
    if (holdsRun) await (replyRun ? replyRun.show(words, at) : runs.show(seat.chat_bot_id, words, at));
    await seats.doing(seat, words, at, call);
  };
}
