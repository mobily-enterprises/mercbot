import { createTool } from "@jskit-ai/agent/server";
import { appFor } from "@local/files/office-apps";
import { z } from "zod";
import { APPROVAL_OPTIONS } from "./botActions.js";
import { computerFailure } from "./computerFailures.js";
import { pictureTold } from "./pictureTold.js";
import { savedLogin } from "./vaultLogins.js";
import { vaultRefusal } from "./vaultTools.js";

// The most one typing step takes (use_web_page's text, D-187): a long post, or a letter.
const TYPED_MAX = 5000;

/**
 * A page's text as the bot reads it, the page's own words; a long page's part says where it ends and how to read on
 * (browser_tabs switch with `from`), so the bot never takes the part for the whole.
 */
const pageText = (page, untrusted) => {
  const text = String(page.text || "");
  const end = (Number(page.from) || 0) + text.length;
  const more = Number(page.length) > end
    ? { more: `This is the page's text from character ${Number(page.from) || 0} to ${end} of ${page.length}. To read on, use browser_tabs switch to this tab with from ${end}.` }
    : {};
  return { text: untrusted(text), ...more };
};

// What a site answers when it refuses a browser outright rather than lacking the page: forbidden, not acceptable, too many
// requests, unavailable for legal reasons.
const REFUSALS = Object.freeze([403, 406, 429, 451]);
/** A page's site, "shop.example.com", or the address as given when it isn't one. */
const siteOf = (address) => {
  try {
    return new URL(address).host || address;
  } catch {
    return address;
  }
};

// A step that signs in, and the words of a step that does something final besides (sends, buys, books, posts, removes,
// or a form's own Submit, Confirm, Reply or Sign up): signing in is never a step to approve, but a final step that also
// names a sign-in still is. A word too many only asks once more.
const SIGN_IN = /\b(log ?in|sign ?in|login|signin)\b/iu;
const FINAL_WORDS = new RegExp(String.raw`\b(send|buy|book|post|delete|remove|save|pay|order|purchase|checkout|check out|publish|share|` +
  String.raw`transfer|cancel|submit|confirm|reply|comment|sign ?up|register|subscribe|unsubscribe|accept|approve|decline|apply|` +
  String.raw`donate|place|invite)\b`, "iu");

// The search engines whose results pages are only a way to a source, never one (Google's in any country).
const SEARCH_SITES = /(?:^|\.)(?:google\.[a-z.]+|bing\.com|duckduckgo\.com)$/u;
/** Whether an address is a search engine's results page: its /search, or a `q` query (DuckDuckGo's /?q=…). */
const searchResults = (address) => {
  try {
    const url = new URL(address);
    return SEARCH_SITES.test(url.hostname.toLowerCase()) && (url.pathname.startsWith("/search") || url.searchParams.has("q"));
  } catch {
    return false;
  }
};

/** A failure in words for the bot: one still going (inTime) didn't fail, so it isn't said to have. */
const failed = (prefix, error) => (error?.stillGoing ? error.message : `${prefix}: ${error.message}`);

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const OPEN_WEB_PAGE_INPUT = z.object({
  url: z.string().min(3).max(2000).describe("The address to open"),
  newTab: z.boolean().optional().describe("Open it in a new tab, leaving the tabs already open as they are")
});
const BROWSER_TABS_INPUT = z.object({
  action: z.enum(["list", "switch", "close"]).describe("What to do"),
  tab: z.number().int().min(1).optional().describe("The tab's number in the list, for switch and close"),
  from: z.number().int().min(0).optional().describe("With switch: read the page's text from this character on, to read on down a long page")
});
const USE_WEB_PAGE_INPUT = z.object({
  instruction: z.string().min(3).max(500),
  text: z
    .string()
    .min(1)
    .max(TYPED_MAX)
    .optional()
    .describe("The exact text to type into the field instruction names, line breaks included; typed exactly as given"),
  replace: z.boolean().optional().describe("With text: clear what the field holds first, instead of adding to its end"),
  file: z
    .string()
    .regex(/^\/files\//u)
    .max(1000)
    .optional()
    .describe("One of the chat's files to upload with the button or field instruction names: its path, /files/chat/… or /files/shared/…"),
  final: z
    .boolean()
    .describe(
      "True only when the step sends, buys, books, posts, deletes or saves a change. Signing in, searching, filtering, opening links and reading are never final."
    )
});
const SIGN_IN_WITH_SAVED_LOGIN_INPUT = z.object({ site: z.string().min(3).max(200).describe("The site, e.g. example.com") });
const ASK_FOR_LOGIN_INPUT = z.object({
  site: z.string().min(3).max(200).describe("The site, e.g. example.com"),
  kind: z.enum(["login", "code"]).describe("A username and password, or a one-time code")
});
const OPEN_ON_SCREEN_INPUT = z.object({
  path: z
    .string()
    .regex(/^\/files\//u)
    .max(1000)
    .describe("The file to open: a document, spreadsheet, presentation or PDF in /files/chat/… or /files/shared/…, as list_files shows it")
});
const ASK_FOR_HELP_INPUT = z.object({ task: z.string().min(3).max(160).describe("What they should do, e.g. Sign in to example.com") });

/**
 * What a bot does when text it typed came back wrong: types it again into the same box, cleared first, never into a new
 * composer or tab, and tells the person if that's still wrong (D-187).
 * @param {string} instruction the step's instruction, naming the box
 */
function typeAgain(instruction) {
  return `That box is still open, holding what boxNowHolds shows. Type into the same box again: use_web_page with the instruction ` +
    `${JSON.stringify(instruction)}, the same text and replace true, which clears it first. Never open a new composer, post or tab to try ` +
    "again. If it's still wrong after that, stop and tell the person what the box holds.";
}

/**
 * Web work on the chat's computer (D14): one screenshot per page it worked on (none of a page that answered an error),
 * signing in without secrets passing through the bot, and handing the screen to the person. A saved login is the home's
 * vault's (D8), in any chat; what the computer signs in to is the chat's, said in one line once a page shows the site
 * accepted it (`signIns`, bug 60).
 * @param {object} shared
 * @param {import("./types.js").TurnRepository} shared.turns records.turns
 * @param {{ openLogins: (site: string, options: object) => Promise<object[]> }} shared.account the account capability (the home's vault)
 * @param {import("./types.js").CallOptions} shared.call the turn's call options
 * @param {import("./types.js").Approvals} shared.approvals
 * @param {import("@local/computer/server/types").Computer} shared.computer
 * @param {string} shared.computerId
 * @param {string} shared.chatId
 * @param {string} shared.userId the person the turn works for, whose words alone give a password
 * @param {ReturnType<typeof import("./signInCodes.js").signInsWaiting>} shared.signIns the turn's typed sign-ins, each
 *   said once a page a step shows says the site accepted it
 * @param {string | null} shared.workingRequestId
 * @param {object[]} shared.after
 * @param {{ name: string, caption: string }[]} shared.screenshots
 * @param {(text: string) => string} shared.untrusted
 * @param {import("./types.js").InTime} shared.inTime
 * @param {{ tabs: Array<{ tab: number, title: string, url: string, current: boolean }> | null }} shared.browser the tabs
 *   the browser last said it had in this reply (D-186), which the reply's check reads
 * @param {(error: unknown) => Promise<object | null>} shared.asked a step refused with an ask, as the turn answers it
 *   (askCards.js createTurnAsks, D-281); null for any other error
 * @param {(virtualPath: string) => Promise<object>} shared.existingFile one of the turn's files, as the file store finds
 *   it in the turn's place, or a 404 or 400 FilesError when it isn't one (open_on_screen's check before the computer wakes)
 */
export function buildWebTools({
  turns,
  account,
  call,
  approvals,
  computer,
  computerId,
  chatId,
  userId,
  signIns,
  workingRequestId,
  after,
  screenshots,
  untrusted,
  inTime,
  browser = { tabs: null, finished: false },
  asked,
  existingFile
}) {
  const tools = {};
  /**
   * A computer step's failure in words for the bot: one still going isn't said to have failed, and a start that failed
   * is said as the computer tells its people, never in its own error's words (computerFailures.js).
   */
  const stepFailed = async (prefix, error) => (error?.stillGoing ? error.message : `${prefix}: ${await computerFailure(computer, computerId, error)}`);
  /**
   * A page's screenshot under the reply, among the pages it used, captioned with its title: none of a search engine's
   * results, which only led to the pages, nor of one whose screenshot didn't come in time (a heavy page read without it).
   */
  const pictured = (page) => {
    if (page.screenshot && !searchResults(page.url)) screenshots.push({ name: page.screenshot, caption: page.title || page.url });
  };
  /**
   * The browser's tabs as the computer answered them (D-186), kept for the reply's check and told to the bot as they are:
   * what it says of its tabs is this list, nothing else.
   */
  const tabsTold = (tabs) => {
    if (!Array.isArray(tabs)) return {};
    browser.tabs = tabs;
    return {
      tabs: tabs.map(({ tab, title, url, current }) => ({ tab, title: untrusted(String(title || "(no title yet)").slice(0, 120)), url, ...(current ? { current: true } : {}) })),
      tabsNote: `${tabs.length} ${tabs.length === 1 ? "tab is" : "tabs are"} open now, exactly these.`
    };
  };
  /**
   * A dialog or overlay in front of the page (a cookie banner, a sign-in prompt): the person sees
   * it in the screenshots even though the page's text reads as if it weren't there.
   */
  const coveredBy = (page) =>
    page.covering
      ? {
          covered: untrusted(page.covering),
          note:
            "Something is covering the page on screen, so the person can't see what's behind it. Deal with it first (use_web_page, e.g. reject or close it, never accepting anything on their behalf beyond cookies being refused or a box closed), then read the page again before saying what's there."
        }
      : {};

  /** The tool only requests a hand-over; the service records it together with its card (D-14). */
  async function handOver(given) {
    if (after.some((message) => message.kind === "handover")) return;
    // The task shows in the sidebar and on the card, so a password in it is blanked.
    const task = String(given)
      .replace(/\b(password|passcode|pin|pw)\b(\s*(is|:|=)?\s*)\S+/giu, "$1$2•••")
      .replace(/(\S+)\s*\/\s*\S+(?=\s*\)?\s*$)/u, "$1");
    const shot = await inTime(computer.screenshot(String(computerId)), "The screenshot").catch(() => null);
    after.push({ kind: "handover", role: "bot", body: { task, status: "pending", screenshot: shot } });
  }

  async function openWebPage({ url, newTab = false }) {
    try {
      const page = await inTime(computer.browse(String(computerId), url, { newTab: Boolean(newTab) }), "Opening the page");
      // A page that answered an error is the site's error page, not the page: the bot is told, and its screenshot isn't
      // shown under the reply. A missing one is most often an address guessed rather than followed; any other error's
      // page is read too, as it may be a wall (a sign-in, a check that the visitor is a person).
      if (page.status === 404 || page.status === 410) {
        return { error: `That page doesn't exist (${page.status}). Use the links on the site's own pages instead of guessing addresses.` };
      }
      // A site that refuses the browser most often refuses every computer in a data centre, where the bot's is: the bot
      // says so plainly and offers the person its screen or their own device, rather than trying again (2026-12-18). Its
      // page may still be a wall (a 403 sign-in, a check that the visitor is a person), met as any other first.
      if (REFUSALS.includes(page.status)) {
        return {
          error: `${siteOf(page.url || url)} refused your browser (${page.status}). If its page asks you to sign in or to prove you're a person, deal with that as with any wall. ` +
            "Otherwise many sites refuse computers in data centres, as yours may be: say plainly that the site refused you, then call ask_for_help so the " +
            "person can try it on your screen, or suggest they open it on their own device.",
          title: untrusted(page.title || ""),
          ...pageText(page, untrusted)
        };
      }
      if (page.status >= 400) {
        return {
          error: `The site answered ${page.status} for that page, so it isn't shown. If it asks you to sign in or to prove you're a person, deal with that as with any wall; otherwise use the links on the site's own pages, or try again later.`,
          title: untrusted(page.title || ""),
          ...pageText(page, untrusted)
        };
      }
      pictured(page);
      await signIns.seen(page);
      return {
        url: page.url,
        title: untrusted(page.title || ""),
        ...pageText(page, untrusted),
        ...(page.alreadyOpen ? { note: "That page was already open in a tab: you're on that tab now, and nothing new was opened." } : {}),
        ...coveredBy(page),
        ...pictureTold(page),
        ...tabsTold(page.tabs)
      };
    } catch (error) {
      return (await asked(error)) ?? { error: await stepFailed("Couldn't open that page", error) };
    }
  }
  tools.openWebPage = createTool(
    Object.freeze({
      id: "open_web_page",
      description:
        "Open a web page in your own browser and read its text. Use it to look things up on the web. On a site, reach its other pages through its own links rather than guessing their addresses. " +
        "Without newTab it replaces the page in your current tab. With newTab true it opens the page in a new tab, which becomes your current tab, and every other tab stays open as it was: " +
        "use it whenever the person wants several pages open, or wants pages left open for them. The result lists every tab open afterwards.",
      inputSchema: OPEN_WEB_PAGE_INPUT,
      execute: (input, options) => openWebPage(input, options)
    })
  );
  async function browserTabs({ action, tab, from = 0 }) {
    try {
      const answered = await inTime(computer.tabs(String(computerId), { action, tab, from }), "The tabs");
      if (action === "switch") {
        pictured(answered);
        await signIns.seen(answered);
      }
      const page = action === "switch"
        ? { url: answered.url, title: untrusted(answered.title || ""), ...pageText(answered, untrusted), ...coveredBy(answered), ...pictureTold(answered) }
        : {};
      return { ...page, ...tabsTold(answered.tabs) };
    } catch (error) {
      return (await asked(error)) ?? { error: await stepFailed(`Couldn't ${action} the tabs`, error) };
    }
  }
  tools.browserTabs = createTool(
    Object.freeze({
      id: "browser_tabs",
      description:
        "Your browser's tabs, which the person sees when they watch or take over your computer. list: every tab open now, with its number, title, address and which is your current one. " +
        "switch: make tab number `tab` your current tab (your next steps work on it) and read it; a long page is read a part at a time, and with from you read on from that character. close: close tab number `tab` (never the last one). " +
        "Each answers the tabs open afterwards. Before you tell the person which tabs are open, list them, and say only what the list shows.",
      inputSchema: BROWSER_TABS_INPUT,
      execute: (input, options) => browserTabs(input, options)
    })
  );
  async function useWebPage({ instruction, final: flagged, text = "", replace = false, file = "" }) {
    if (text && file) return { error: "Type text or upload a file in one step, not both." };
    // The chat's computer has the chat's files and the home's, never one bot's own (D-197).
    if (/^\/files\/bot(\/|$)/u.test(file)) {
      return { error: "The chat's computer has /files/chat and /files/shared, not /files/bot: copy the file to /files/chat first, then upload it from there." };
    }
    // Signing in is never a step to approve; a step that does something final besides is.
    const final = flagged && !(SIGN_IN.test(instruction) && !FINAL_WORDS.test(instruction));
    // A password is only typed when the person the turn works for gave it in this chat, never one read on a page or
    // written by someone else; otherwise the vault or the secure form does it. Text typed exactly into a password box is
    // one too.
    const typed = text && /\bpass(?:word|code)\b/iu.test(instruction)
      ? [null, text]
      : /\btype\s+["“']?(.+?)["”']?\s+(?:into|in)\b[^.]*\bpass(?:word|code)\b/iu.exec(instruction);
    if (typed) {
      // One message holding it, found by the database however far back (turnRepository.js `textHas`).
      const filters = { role: "user", kind: "text", authorUserId: String(userId), textHas: typed[1] };
      const given = await turns.messages(chatId, filters, { newestFirst: true, limit: 1 }, call)
        .then((messages) => messages.length > 0)
        .catch(() => false);
      if (!given) {
        return {
          error: "Only type a password the person gave you in this chat. Use sign_in_with_saved_login, then ask_for_login, instead."
        };
      }
    }
    if (final && after.some((message) => message.kind === "choice" && message.body.purpose === "approval")) {
      return { status: "waiting_for_approval", note: "One step is already waiting for their OK on the card; stop here." };
    }
    if (final) {
      const decision = await approvals.decide(`on a web page: ${instruction}`, {}, call);
      if (decision === "ask") {
        const shot = await inTime(computer.screenshot(String(computerId)), "The screenshot").catch(() => null);
        if (shot) screenshots.push({ name: shot, caption: "Ready to go ahead" });
        after.push({
          kind: "choice",
          role: "bot",
          body: {
            purpose: "approval",
            question: `Shall I go ahead and ${instruction.replace(/^\w/u, (letter) => letter.toLowerCase())}?`,
            options: APPROVAL_OPTIONS,
            multi: false,
            chosen: null,
            action: { id: "use_web_page", args: { instruction, ...(text ? { text, replace } : {}), ...(file ? { file } : {}) } },
            ...(workingRequestId ? { requestId: String(workingRequestId) } : {})
          }
        });
        return {
          status: "waiting_for_approval",
          note: "Nothing has been submitted. Summarise exactly what's filled in and say it's waiting for their OK on the card below."
        };
      }
    }
    try {
      const given = text ? { text, replace } : file ? { file } : null;
      const result = await inTime(computer.act(String(computerId), instruction, given), "That step");
      pictured(result);
      if (final && result.success) browser.finished = true;
      // A step that pressed on (not one typing or uploading) on a page still asking for a login typed in: the bot is told.
      const signIn = await signIns.seen(result, { pressed: !given });
      // What the box holds after typing is the page's, shown so the bot says only what's really in it.
      const box = typeof result.field === "string" ? { boxNowHolds: untrusted(result.field) } : {};
      // Text that came back wrong is fixed in the box that holds it, never by opening another composer or tab, as a bot
      // did post after post on 1 Dec (D-187).
      const again = text && box.boxNowHolds && !result.success ? { next: typeAgain(instruction) } : {};
      // What Stagehand says it did and the page's title are the page's words, marked as such like its text.
      return {
        success: result.success,
        detail: untrusted(result.message || ""),
        url: result.url,
        title: untrusted(result.title || ""),
        ...box,
        ...again,
        ...signIn,
        ...coveredBy(result),
        ...pictureTold(result)
      };
    } catch (error) {
      return (await asked(error)) ?? { error: await stepFailed("That didn't work", error) };
    }
  }
  tools.useWebPage = createTool(
    Object.freeze({
      id: "use_web_page",
      description:
        "Do exactly one thing on the page that's open in your browser: one click, typing into one field, pressing Enter or choosing one option. Describe it in plain words. A form takes one call per field. To type more than a few words (a post, a message, an address, anything with line breaks), put the exact text in text and name the field in instruction (\"the post's text box\"): it's typed key for key, line breaks included, and the result shows what the box then holds. Never put such text in instruction, where it's retyped and can come out cut short. To upload one of your files (a picture for a post, a document for a form), put its path in file (/files/chat/… or /files/shared/…, as list_files shows it: the chat's computer has no /files/bot, so copy one from there to /files/chat first) and name the upload button or field in instruction; then look at the page to see it took it. Set final to true only if this step sends, buys, books, posts, deletes or saves a change for the person; signing in, searching and moving between pages are never final.",
      inputSchema: USE_WEB_PAGE_INPUT,
      execute: (input, options) => useWebPage(input, options)
    })
  );
  /**
   * Signing in without secrets passing through the bot: a login saved in the home's vault first, then the person's
   * secure form; the values are typed into the page by Mercbot.
   */
  async function signInWithSavedLogin({ site }) {
    let login;
    try {
      login = await savedLogin(account, site, call);
    } catch (error) {
      return vaultRefusal(error);
    }
    if (!login) return { status: "none saved", note: "There's no saved login for this site. Use ask_for_login next." };
    try {
      const result = await inTime(
        computer.fill(String(computerId), { site, username: login.username, password: login.password }),
        "Filling in the login"
      );
      // The screenshot's caption and the bot's note say what happened: filled in, or a page with no sign-in form.
      const found = result.filled.length > 0;
      if (result.screenshot) screenshots.push({ name: result.screenshot, caption: found ? "Login filled in" : "No sign-in form found" });
      // Typed in only: the chat hears the computer signed in once a page shows the site accepted it (bug 60).
      if (result.filled.includes("password")) signIns.typed({ site, url: result.url });
      return {
        status: found ? "filled" : "no sign-in form found",
        filled: result.filled,
        username: login.username,
        vaultItem: login.label,
        note: found
          ? "Now press the site's sign-in button yourself; don't ask the person first."
          : "Nothing was typed: the page open in your browser has no sign-in form. Open the site's sign-in page, then call this again.",
        ...pictureTold(result)
      };
    } catch (error) {
      return { error: await computerFailure(computer, computerId, error) };
    }
  }
  tools.signInWithSavedLogin = createTool(
    Object.freeze({
      id: "sign_in_with_saved_login",
      description:
        "Fill in a login saved in the home's vault for the site open in your browser. You never see the password. " +
        "Afterwards, look at the page and press the site's sign-in button yourself.",
      inputSchema: SIGN_IN_WITH_SAVED_LOGIN_INPUT,
      execute: (input, options) => signInWithSavedLogin(input, options)
    })
  );
  async function askForLogin({ site, kind }) {
    if (after.some((message) => message.kind === "secure_form")) return { status: "already asked" };
    /** The sign-in page's address, so it can be reopened if the computer moves on or restarts. */
    const url = (await computer.status(String(computerId)).catch(() => null))?.url || "";
    after.push({
      kind: "secure_form",
      role: "bot",
      body: { site: site.trim(), form: kind, status: "pending", ...(/^https?:/u.test(url) ? { url } : {}) }
    });
    return { status: "waiting_for_user", note: "Say the secure form is below and that you never see what they type; then stop." };
  }
  tools.askForLogin = createTool(
    Object.freeze({
      id: "ask_for_login",
      description:
        "Post a secure form so the person can enter a login (or a one-time code) for the site open in your browser. Only private values go through it; you never see them, and Mercbot types them into the page. Open the sign-in page first. Then stop and wait; closing the form means no.",
      inputSchema: ASK_FOR_LOGIN_INPUT,
      execute: (input, options) => askForLogin(input, options)
    })
  );
  /** One of the chat's files in its office app on the computer's screen, as the viewer's "Edit on computer" opens it (D-23). */
  async function openOnScreen({ path }) {
    // The chat's computer has the chat's files and the home's, never one bot's own (D-197).
    if (/^\/files\/bot(\/|$)/u.test(path)) {
      return { error: "The chat's computer has /files/chat and /files/shared, not /files/bot: copy the file to /files/chat first, then open it from there." };
    }
    // Waking the computer takes time and counts it (D-73): a file no office app opens, or one that isn't there, is
    // refused first, as the person's Edit on computer refuses it (registerRoutes.js), and the computer stays as it is.
    if (!appFor(path)) {
      return { error: `No office app opens ${path}: open_on_screen opens documents, spreadsheets, presentations and PDFs.` };
    }
    try {
      await existingFile(path);
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 400) {
        return { error: `There's no file ${path}: check its path with list_files, or make it there first (a blank one with use_app or run_command).` };
      }
      return { error: failed("Couldn't open it on your screen", error) };
    }
    try {
      // The bot's own open, refused while a person has control of the computer (D16), unlike the person's Edit on computer.
      await inTime(computer.botOpen(String(computerId), path), "Opening the file");
      return {
        status: "open",
        note: `${path} is open in its app on your screen. Call ask_for_help now so the person can take over and work in it; what they save goes into that file.`
      };
    } catch (error) {
      return (await asked(error)) ?? { error: await stepFailed("Couldn't open it on your screen", error) };
    }
  }
  tools.openOnScreen = createTool(
    Object.freeze({
      id: "open_on_screen",
      description:
        "Open one of the chat's files in its office app (WordCraft for documents, GridCraft for spreadsheets, DeckCraft for presentations, PdfCraft for PDFs) in a window on your computer's screen, " +
        "for the person to work in: type, paste, edit, save. Then call ask_for_help so they can take over. For a blank one, make the empty file in /files/chat first (use_app or run_command). " +
        "Your own changes to a file go through use_app, not this.",
      inputSchema: OPEN_ON_SCREEN_INPUT,
      execute: (input, options) => openOnScreen(input, options)
    })
  );
  /**
   * The card shows the screen live, so the bot is told the page it's on (its site and path, never its query, which may
   * hold a token), to say which page that is: never that a page the card asks for is open when another one is.
   */
  async function askForHelp({ task }) {
    await handOver(task);
    const url = (await computer.status(String(computerId)).catch(() => null))?.url || "";
    const page = /^https?:/iu.test(url) ? new URL(url) : null;
    if (!page) return { status: "waiting_for_user", note: "Say in a line that the screen is theirs now, then stop." };
    const shown = untrusted(`${page.host}${page.pathname === "/" ? "" : page.pathname}`.slice(0, 200));
    return {
      status: "waiting_for_user",
      note: `The card shows your screen as it is now, on ${shown}. In one line say which page that is and that the screen is ` +
        "theirs now, then stop. If it isn't the page your card asks them to use, say so plainly: never say a page is open " +
        "that isn't this one."
    };
  }
  tools.askForHelp = createTool(
    Object.freeze({
      id: "ask_for_help",
      description:
        "Hand your screen to the person when only they can do a step, such as signing in to a website (never ask for passwords in the chat). This posts the card that is their only way onto your screen, so call it every time they need the screen, even if you did before or the page is already open. Open the right page first, then stop and wait.",
      inputSchema: ASK_FOR_HELP_INPUT,
      execute: (input, options) => askForHelp(input, options)
    })
  );
  return tools;
}
