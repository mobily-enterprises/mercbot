// What a reply may claim (D-48): the words that say something happened, the notes, signed by Mercbot, that
// send a reply back once when its tools didn't do it (CLAIM_CHECKS, in order), and passwords blanked from what a bot
// writes.
import { DRIVE_TOOLS } from "./driveTools.js";
import { GITHUB_CHANGES } from "./githubTools.js";
import { APP_ACTIONS } from "./appTools.js";
import { MAIL_CHANGES } from "./mailTools.js";
import { SEDNA_CHANGES } from "./sednaActions.js";
import { checkTexts } from "@jskit-ai/agent/server";

/** One plain line for the sidebar preview: markdown symbols and link targets removed. */
const opening = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/**
 * After a status line was posted, a short "I'll … now" lead in the reply says it a second time.
 * After a status line, a short one-sentence announcement of what the bot is about to do ("I'll
 * check both your calendars.") says it again, so it goes too.
 */
export function withoutRepeat(text, posted) {
  const [first, ...rest] = String(text || "").split(/\n\s*\n/u);
  const announces = /^(?:I'll|I will|Let me|First,? I'll)\b[^.!?\n]*[.!]?$/iu.test(first.trim()) ||
    /^(?:I'll|I will|Let me|On it|Sure)\b.*\bnow\b/iu.test(first.trim());
  const again = posted.some((line) => opening(line) && opening(first) === opening(line)) ||
    (posted.length > 0 && first.length < 120 && announces);
  return again && rest.length ? rest.join("\n\n") : text;
}

// A reply that speaks of pictures when none were made: always for the history note's wording, and
// otherwise when the person asked for a picture and the reply doesn't say it couldn't.
// "Image" and "versions" ask for one only after a making word ("make three versions"): an app brief's "image allowed" or
// "versions under each item" isn't a picture asked for (D-192: the Builder's build was sent back for one, 1 Dec).
const PICTURE_WORDS =
  /\b(?:pictures?|drawings?|illustrations?|artwork|paintings?|watercolou?rs?|cartoony|cartoons?|versions?|styles?|takes?)\b/iu;
const WANTS_PICTURE =
  /\b(?:draw|picture|illustrat\w*|paint\w*|sketch\w*|styles?|watercolou?r|cartoon\w*|photo|make (?:it|the|him|her))\b|\b(?:make|draw|create|generate|design|do|give me)\b[^.\n]{0,40}\b(?:images?|versions?)\b/iu;
function claimsPicture(asked, reply) {
  if (/\(pictures? shown/iu.test(reply)) return true;
  return (
    WANTS_PICTURE.test(String(asked || "")) &&
    PICTURE_WORDS.test(reply) &&
    !/\b(?:can't|cannot|couldn't|unable|isn't switched on)\b/iu.test(reply)
  );
}
const PICTURE_CHECK =
  "(Check from Mercbot: your reply talks about a picture, but you didn't call make_picture in this reply, so no picture is shown. If the person wants a picture, call make_picture now; otherwise answer again without saying a picture is shown.)";
// Saying no to a real person or a logo, then offering instead of drawing the alternative.
const REFUSES_PICTURE = /\b(?:don't|do not|can't|cannot|won't)\b[^.\n]{0,60}\b(?:real,? (?:named )?(?:people|person)|logos?)\b/iu;
const REFUSAL_CHECK =
  "(Check from Mercbot: you said you don't make that picture, but you didn't call make_picture with an alternative. Keep your one line saying no, and call make_picture now with an original alternative, without asking: for a person, only objects and symbols that suggest them, with no person or figure at all, not even a silhouette.)";
const CALENDAR_ACTIONS = ["add_calendar_event", "change_calendar_event", "delete_calendar_event", "answer_invitation"];
export const DRIVE_ACTIONS = ["list_drive_files", "create_drive_document", "bin_drive_file", "save_to_drive", ...DRIVE_TOOLS];
const CLAIMS_APPS = new RegExp(
  String.raw`\b(?:renamed|added|created|saved|updated|changed|marked|removed|` +
    String.raw`made)\b[^\n]{0,120}\b(?:fields?|tables?|apps?|drafts?|records?|labels?|` +
    String.raw`watch(?:es)?)\b|\bI(?:'m| am|'ll| will) (?:now )?(?:be )?(?:watching|` +
    String.raw`keeping an eye)\b`,
  "iu"
);
const APPS_CHECK =
  "(Check from Mercbot: your reply says an app, table, field or record changed, but you didn't call any Apps tool in this reply, so nothing changed. Do it now with the right tool, or answer again without claiming it.)";
const CLAIMS_DRIVE = new RegExp(
  String.raw`\b(?:Google Drive|OneDrive|your Drive|my Drive)\b[^\n]{0,160}\b(?:files?|docs?|` +
    String.raw`documents?|listed|below|under)\b|\b(?:files?|documents?)\b[^\n]{0,80}\b(?:in|` +
    String.raw`from) (?:your|my) (?:Google )?(?:Drive|OneDrive)\b`,
  "iu"
);
const DRIVE_CHECK =
  "(Check from Mercbot: your reply talks about the person's Google Drive or OneDrive files, but you didn't call any drive tool (list_drive_files, drive_find, drive_read, drive_comments, drive_change, save_to_drive, create_drive_document or bin_drive_file) in this reply, so nothing was read, made or moved there. Do it now with the right tool, or answer again without claiming it.)";
const CLAIMS_CALENDAR = new RegExp(
  String.raw`\b(?:I've|I have|I|it's|it is|it's been|has been|is now)\s+(?:now\s+)?(?:added|` +
    String.raw`booked|put|scheduled|moved|changed|updated|removed|deleted|cancelled|accepted|` +
    String.raw`declined)\b[^.\n]{0,80}\b(?:calendars?|events?|invitations?|lunch|dinner|meeting|` +
    String.raw`appointment|booking|entry|reservation|call)\b|\b(?:Added|Removed|Moved|Changed|` +
    String.raw`Accepted|Declined)\s+["“][^"”\n]{1,200}["”]\s+(?:to|from|in|` +
    String.raw`on)\s+(?:Google Calendar|Outlook|your calendar)|\b(?:taken|is|it's|` +
    String.raw`now)\s+off\s+(?:your|the)\s+calendar\b`,
  "iu"
);
const CLAIMS_MAIL = new RegExp(
  String.raw`\b(?:I've|I have|I|it's|it is|they're|they are|has been|have been|is now|` +
    String.raw`are now)\s+(?:now\s+)?(?:forwarded|archived|binned|moved|labell?ed|starred|flagged|` +
    String.raw`unstarred|deleted|marked)\b[^.\n]{0,80}\b(?:emails?|messages?|mails?|drafts?|inbox|` +
    String.raw`bin|trash|spam|junk|labels?|folders?|read|unread)\b|^(?:Forwarded|Archived|` +
    String.raw`Moved to the bin|Marked as spam|Deleted the draft|Saved a draft):`,
  "imu"
);
const MAIL_CHECK =
  "(Check from Mercbot: your reply says mail was forwarded, sorted, labelled or a saved draft changed, but you didn't call forward_email, organise_email, mail_labels or mail_drafts in this reply, so nothing changed. Do it now with the right tool, or answer again without saying it's done.)";
const GITHUB_WRITES = [...GITHUB_CHANGES, "github_comment"];
const CLAIMS_GITHUB = new RegExp(
  String.raw`\b(?:I've|I have|I|it's|it is|has been|have been|is now)\s+(?:now\s+)?(?:opened|` +
    String.raw`created|merged|closed|reopened|approved|labell?ed|commented|released|published|made|` +
    String.raw`deleted|re-?ran)\b[^.\n]{0,80}\b(?:issues?|pull requests?|PRs?|branch(?:es)?|` +
    String.raw`labels?|releases?|reviews?|discussions?|runs?|workflows?)\b|^(?:Opened issue|` +
    String.raw`Merged pull request|Made the branch|Opened pull request|Approved|` +
    String.raw`Published release):?`,
  "imu"
);
const GITHUB_CHECK =
  "(Check from Mercbot: your reply says something changed on GitHub, but you didn't call github_change, github_discussions or github_comment in this reply, so nothing changed. Do it now with the right tool, or answer again without saying it's done.)";
// A reply that ends by announcing its next step ("let me read the whole file") and stops there
// (D-47): the model sometimes ends its turn before the work, most often on the command line.
// A reply the provider cut off before it ended (generateReply's `cut`): written again, whole, once.
export const CUT_CHECK =
  "(Check from Mercbot: your reply was cut off before it ended, part-way through a sentence, so the person can't read the rest. Write your whole reply again, complete, as briefly as it needs.)";
// The generic checks' notes, signed by Mercbot (D-48; @jskit-ai/agent).
export const CHECKS = checkTexts("Mercbot");
// Words that say files are attached, unless they say they aren't (D-48).
const CLAIMS_FILES = new RegExp(
  String.raw`\b(?:attached|attaching|file cards?|cards? (?:below|under)|here (?:they are|it is|` +
    String.raw`are the files)|I(?:'ve| have) (?:sent|attached|shared|uploaded) (?:it|them|` +
    String.raw`the files?|both|all))\b`,
  "iu"
);
const DENIES_FILES = /\b(?:not|n't|no|couldn't|can't|cannot|unable)\b[^.\n]{0,40}\b(?:attach|send|find|found|there)/iu;
/** `otherCard`: another kind of card shows under this reply, so "the card below" means that one. */
export const claimsFiles = (text, otherCard = false) => {
  const said = otherCard ? text.replace(/\bcards? (?:below|under)\b/giu, "") : text;
  return CLAIMS_FILES.test(said) && !DENIES_FILES.test(said);
};
/**
 * What every send-back ends with. A check only reads words, so it can be wrong: told to "do it now",
 * a bot that had only explained why it couldn't went and logged a made-up record.
 */
export const ONLY_WHAT_WAS_ASKED =
  "Do something only if the person really asked for it, with what they gave you. Never make up a record, event or message to make your words true. If nothing needs doing, just answer again, plainly. Write to the person as if this note didn't exist: never mention it, or apologise for what it asked about.";
export const FILES_CHECK =
  "(Check from Mercbot: your reply says files are attached, but no file card will show under it, because you haven't attached anything in this reply. Attach the existing files now with send_files (find their paths with list_files if needed), then reply naming them without their paths. If a file can't be found, say so plainly and offer the closest matches.)";
const CALENDAR_CHECK =
  "(Check from Mercbot: your reply says you changed the calendar, but you didn't call add_calendar_event, change_calendar_event, delete_calendar_event or answer_invitation in this reply, so nothing changed. Do it now with the right tool, or answer again without saying it's done.)";
// A reply saying it finished something on the web that only a final web step does (D-187).
const CLAIMS_WEB_DONE = new RegExp(
  String.raw`\b(?:I've|I have|I|it's|it is|it's been|has been|is now|now)\s+(?:just\s+|now\s+)?(?:posted|published|submitted|ordered|` +
    String.raw`purchased|bought|paid|checked out|placed (?:the|your|an?) order)\b|\b(?:it's|it is|the post is|they're|is) (?:now )?live\b`,
  "iu"
);
const WEB_DONE_CHECK =
  "(Check from Mercbot: your reply says something was posted, submitted, ordered or paid for, but no step in this reply did it: no use_web_page step with final true went through. Do it now, with the person's OK, or say exactly where it stands: what's filled in, and what's still to be pressed.)";
const CLAIMS_HANDOVER = /\bscreen is (?:now )?yours|\bcard below|\bhand(?:ing|ed|s)?\b[^.\n]{0,40}\bscreen/iu;
const HANDOVER_CHECK =
  "(Check from Mercbot: you told the person you're handing the screen over, but you didn't call ask_for_help, so there's no card and they can't reach your screen. Call ask_for_help now, opening the right page first if needed, or tell them plainly what you will do instead.)";
// Work left on its screen for the person (drafts, a filled form, a page ready to submit) waits for them only with a
// hand-over's card, whose hold keeps the computer awake (D-153): a sentence naming its screen and something left for them.
const LEAVES_WORK = new RegExp(
  String.raw`(?=[^.\n]*\b(?:on|in) my (?:screen|computer|browser)\b)` +
    String.raw`(?=[^.\n]*(?:\bfor you\b|\byou can\b|\byou just\b|\bwhen you['’]re ready\b|\bready to (?:send|submit|post|go|check|review)\b))`,
  "iu"
);
const LEFT_WORK_CHECK =
  "(Check from Mercbot: you said you've left work on your screen for the person, but you didn't call ask_for_help, so there's no card: they can't reach your screen, and it goes to sleep after 5 idle minutes, losing what's open there. Call ask_for_help now with what they should do there, or tell them plainly what you will do instead.)";

// A bot only says what tabs are open on its computer as its browser listed them in this reply (D-186): a reply that names
// tabs as open with no list, or a number of them the list doesn't have, is sent back with what's open.
const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNTED_TABS = new RegExp(String.raw`\b(\d+|both|${NUMBER_WORDS.join("|")})\s+(?:[\w-]+\s+){0,2}tabs\b`, "iu");
const CLAIMS_TABS = new RegExp(
  String.raw`${COUNTED_TABS.source}|\btabs?\b[^.\n]{0,40}\b(?:open|opened|back|restored|reopened|reinstated|up|ready|loaded)\b|` +
    String.raw`\b(?:opened|reopened|restored|reinstated|brought back|put back|left)\b[^.\n]{0,40}\btabs?\b`,
  "iu"
);
const TABS_UNSEEN_CHECK =
  "(Check from Mercbot: your reply says what tabs are open on your computer, but your browser hasn't listed its tabs in this reply, so that isn't known. " +
  "Call browser_tabs with action list and tell the person exactly what it shows: how many tabs, and their titles. If a tab they wanted isn't there, open it with open_web_page and newTab true first. " +
  "If you meant a site's own tabs inside a page, not your browser's, answer again as before.)";
/** The number of tabs a reply names ("four tabs", "3 tabs"), or null. */
export function tabsCounted(text) {
  const said = COUNTED_TABS.exec(String(text))?.[1]?.toLowerCase();
  if (!said) return null;
  if (said === "both") return 2;
  return /^\d+$/u.test(said) ? Number(said) : NUMBER_WORDS.indexOf(said) + 1;
}
/** The check for what a reply says of its browser's tabs, against the tabs listed last in the reply (`seen`), or "". */
export function tabsCheck(text, seen) {
  if (!CLAIMS_TABS.test(String(text))) return "";
  if (!seen) return TABS_UNSEEN_CHECK;
  const said = tabsCounted(text);
  if (said === null || said === seen.length) return "";
  const open = seen.map((tab) => `${tab.tab}. ${tab.title || tab.url}`).join("; ");
  return `(Check from Mercbot: your reply says ${said} tabs, but your browser has ${seen.length} open: ${open}. ` +
    "Tell the person exactly what's open. If a tab they wanted is missing, open it with open_web_page and newTab true, then list the tabs again before you answer.)";
}

/**
 * Passwords a bot read somewhere (a page's printed demo login) are blanked too: in a
 * sentence about signing in, "password: X" and "name / X" keep the name and lose the password.
 */
export function blankPasswords(text) {
  return String(text).split(/(?<=[.!?])(?=\s)|(?<=\n)/u).map((sentence) => {
    if (!/pass(?:word|code)|sign(?:ed)? ?in|log(?:ged)? ?in|login|credentials/iu.test(sentence)) return sentence;
    return sentence
      .replace(/\b(pass(?:word|code)|pw)\b(\s*(?:is|was|:|=)\s*)[*_`"“']*[^\s*_`"”',.;)]+[*_`"”']*/giu, "$1$2•••")
      .replace(/([\w.@+-]{3,}[*_`]*\s*\/\s*)[*_`"“']*[^\s*_`"”',;)]{6,}?[*_`"”']*(?=[\s,;).]|$)/gu, "$1•••");
  }).join("");
}

/**
 * What a turn was about, for the picture check: the person's message, the bot's own last message when it was about a
 * picture (its "Shall I draw that?" answered with "Yes please", but not "Want me to make it an hour?"), and whether
 * pictures were made in this chat lately; from the chat's last few messages (`recent`).
 */
export function turnAbout(recent, botId) {
  const botSaid = [...recent].reverse().find((message) => message.kind === "text" && String(message.authorBotId) === botId)?.body.text || "";
  return [
    [...recent].reverse().find((message) => message.kind === "text" && message.role === "user")?.body.text,
    PICTURE_WORDS.test(botSaid) || /\bdraw/iu.test(botSaid) ? botSaid : "",
    recent.some((message) => message.kind === "pictures") ? "picture" : ""
  ].join("\n");
}

/** Whether the run called any tool of these lists. */
const wrote = (run, ...lists) => run.attempted.some((id) => lists.some((list) => list.includes(id)));

// Records go in the home's tables, never a spreadsheet (D-130): a turn that saved one the person didn't ask for is sent
// back. What the turn saved decides it, not the reply's words; the person's message says whether they asked.
const SPREADSHEET_FILE = /\.(?:xlsx|xls|ods|csv)$/iu;
// Asked in words that mean a spreadsheet: "file" or a sheet named in passing (a setup answer) aren't asking for one.
const ASKS_FOR_SPREADSHEET = /\b(?:spread ?sheets?|google sheets?|excel|xlsx|xls|csv|ods|export\w*|download\w*)\b|\b(?:a|in|into|as) sheet\b/iu;
export const SPREADSHEET_CHECK =
  "(Check from Mercbot: you saved a spreadsheet nobody asked for. Keep these records in the home's tables: use data_tables and table_ensure, add the rows, and remove the spreadsheet you made.)";
// A bot leaves only results in the person's folders (D-184): a turn that left more than this many files there is sent back
// once, to keep the results and put its in-between files in /work, which is emptied when its job is done.
export const LEFTOVERS_MOST = 3;
const LEFTOVERS_NAMED = 10;
/** The files in the person's folders a turn saved, when there are more than LEFTOVERS_MOST; else none. */
export const leftFiles = (saved) => {
  const files = saved.filter((file) => file.startsWith("/files/"));
  return files.length > LEFTOVERS_MOST ? files : [];
};
const leftoversCheck = (files) => {
  const named = files.slice(0, LEFTOVERS_NAMED).join(", ");
  const more = files.length > LEFTOVERS_NAMED ? ` and ${files.length - LEFTOVERS_NAMED} more` : "";
  return `(Check from Mercbot: your reply leaves ${files.length} files in the person's folders: ${named}${more}. ` +
    "If they are the results the person asked for, keep them and say what each is. Otherwise move the in-between ones to " +
    "/work, which is emptied when your job is done, or delete them, so only the results stay.)";
};

/** Whether a turn saved a spreadsheet that the person's message (`about`) didn't ask for. */
export const unaskedSpreadsheet = (saved, about) => saved.some((file) => SPREADSHEET_FILE.test(file)) && !ASKS_FOR_SPREADSHEET.test(String(about || ""));

/**
 * The checks of what a reply claims, in order, each read after the one before sent it back: the check to send it back
 * with, or "". A run's pictures, cards and attempted tools are asked of the run itself, as they join the reply only
 * when it finishes.
 * @type {((run: object, text: string, about: string) => string)[]}
 */
export const CLAIM_CHECKS = [
  // A bot only says it handed its screen over, or left work there for the person (D-153), once the card exists; any
  // other card below is a card too, so a reply that made one is not sent back over its own words.
  (run, text) => {
    if (!run.tools.askForHelp || run.showsCard()) return "";
    return CLAIMS_HANDOVER.test(text) ? HANDOVER_CHECK : LEAVES_WORK.test(text) ? LEFT_WORK_CHECK : "";
  },
  // Tabs are only open as the browser listed them in this reply (D-186).
  (run, text) => (run.tools.browserTabs ? tabsCheck(text, run.tabsSeen()) : ""),
  // Something is only posted, submitted or paid for on the web once a final step did it in this reply (D-187); a reply
  // waiting on a card, or whose other tools did the work, hasn't claimed it.
  (run, text) => (run.tools.useWebPage && !run.webFinished() && !run.showsCard() && !run.attempted.length && CLAIMS_WEB_DONE.test(text)
    ? WEB_DONE_CHECK
    : ""),
  // A picture only exists once make_picture made it. A copy that can't make pictures (D-72) has nothing to send back.
  (run, text, about) => {
    if (!run.picturesOn || run.madePicture()) return "";
    return REFUSES_PICTURE.test(text) ? REFUSAL_CHECK : claimsPicture(about, text) ? PICTURE_CHECK : "";
  },
  // A calendar change only happened if its tool ran.
  (run, text) =>
    (run.tools.addCalendarEvent && !run.attempted.some((id) => CALENDAR_ACTIONS.includes(id)) && CLAIMS_CALENDAR.test(text) ? CALENDAR_CHECK : ""),
  // Drive or OneDrive files are only shown once list_drive_files read them.
  (run, text) => (run.tools.listDriveFiles && !run.attempted.some((id) => DRIVE_ACTIONS.includes(id)) && CLAIMS_DRIVE.test(text) ? DRIVE_CHECK : ""),
  // Mail or GitHub only changed if one of their tools ran (D-42). Mail, GitHub and apps all have labels, so a change in
  // one answers for those words in the others.
  (run, text) => (run.tools.forwardEmail && !wrote(run, MAIL_CHANGES, GITHUB_WRITES, SEDNA_CHANGES) && CLAIMS_MAIL.test(text) ? MAIL_CHECK : ""),
  (run, text) => (run.tools.githubChange && !wrote(run, GITHUB_WRITES, MAIL_CHANGES, SEDNA_CHANGES) && CLAIMS_GITHUB.test(text) ? GITHUB_CHECK : ""),
  // An app, table, field or record only changed if an Apps tool ran (D-35). A reply that ends by asking the person
  // something hasn't claimed it did anything.
  (run, text) => {
    const asking = run.after.some((message) => message.kind === "choice");
    const wroteAny = wrote(run, APP_ACTIONS, MAIL_CHANGES, GITHUB_WRITES, SEDNA_CHANGES);
    return !asking && run.tools.dataCreate && !wroteAny && CLAIMS_APPS.test(text) ? APPS_CHECK : "";
  },
  // A spreadsheet of records nobody asked for goes back once, for the home's tables (D-130).
  (run, _text, about) => (run.tools.tableEnsure && unaskedSpreadsheet(run.savedFiles(), about) ? SPREADSHEET_CHECK : ""),
  // A reply leaving more than a few files in the person's folders goes back once, to leave only its results (D-184).
  (run) => {
    const files = leftFiles(run.savedFiles());
    return files.length ? leftoversCheck(files) : "";
  }
];
