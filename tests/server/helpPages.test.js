import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The help centre's pages (help/*.md), read as files: every page help/index.json lists is there under its title, every
// link between pages reaches a page and a heading the help centre shows, and no page speaks of the chat model chats
// replaced (D-112). These checks read only the files.

const HELP = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../help");
const read = (file) => readFileSync(path.join(HELP, file), "utf8");
const listed = [JSON.parse(read("index.json")), JSON.parse(read("extensions.json"))]
  .flatMap((index) => index.groups.flatMap((group) => group.pages));
const pages = new Map(listed.map((page) => [page.slug, read(`${page.slug}.md`)]));

/** A heading's id as the help centre gives it (src/components/help/HelpCentre.vue, idOf). */
const idOf = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/gu, "");
/** The ids of a page's headings below its title, which the help centre renders and links can point at. */
const headingIds = (text) => new Set([...text.matchAll(/^#{2,6} (.+)$/gmu)].map(([, heading]) => idOf(heading.trim())));
/** Every Markdown link's target in a page. */
const linksOf = (text) => [...text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/gu)].map(([, target]) => target);

// Paths of Mercbot itself, outside the help centre, that a page may link to: Mercbot's templates, and the apps tour
// replayed in the person's home (D-278).
const APP_PATHS = new Set(["/templates", "/?tour=apps"]);

test("every page help/index.json lists is in help/ under its title, once, and every page in help/ is listed", () => {
  assert.equal(new Set(listed.map((page) => page.slug)).size, listed.length, "no page is listed twice");
  for (const page of listed) {
    assert.equal(pages.get(page.slug).split("\n")[0], `# ${page.title}`, `help/${page.slug}.md starts with its title`);
  }
  const files = readdirSync(HELP).filter((name) => name.endsWith(".md") && name !== "WRITING.md");
  for (const file of files) assert.ok(pages.has(file.slice(0, -".md".length)), `help/${file} is listed in help/index.json`);
  assert.equal(listed.length, files.length, "the index lists exactly the pages in help/");
});

// A page's sections are ## headings with ### inside them (help/WRITING.md), the two levels the help centre styles and
// lists under "On this page": a deeper heading would show in the browser's own bold, outside the outline.
test("every page's headings are its sections (##) and their parts (###), nothing deeper", () => {
  const deeper = [...pages].flatMap(([slug, text]) => [...text.matchAll(/^#{4,6} .+$/gmu)].map(([line]) => `${slug}: ${line}`));
  assert.deepEqual(deeper, []);
});

test("every link between help pages reaches a listed page, and a heading on it when it names one", () => {
  const broken = [];
  let checked = 0;
  for (const [slug, text] of pages) {
    for (const target of linksOf(text)) {
      if (/^(?:https?:|mailto:)/u.test(target) || APP_PATHS.has(target)) continue;
      checked += 1;
      const [, page, anchor] = /^(?:\/help\/([a-z0-9-]+))?(?:#(.+))?$/u.exec(target) || [];
      const to = page ?? (target.startsWith("#") ? slug : null);
      if (!to) broken.push(`${slug}: ${target} is not a help page's address (/help/<page>#<heading>)`);
      else if (!pages.has(to)) broken.push(`${slug}: ${target} names no page in help/index.json`);
      else if (anchor && !headingIds(pages.get(to)).has(anchor)) broken.push(`${slug}: ${target} names no heading on ${to}`);
    }
  }
  assert.ok(checked >= 200, "the pages' links are read");
  assert.deepEqual(broken, []);
});

// The chat model chats replaced, in the words a reader would take for a feature that's there.
const OLD_MODEL = [
  [/\/files\/mine\b/u, "/files/mine (a chat's folder is /files/chat)"],
  [/\bnotebook\b/iu, "the home notebook"],
  [/\bmemories\b|\bSettings\W+Memory\b/iu, "memories (Settings → Memory)"],
  [/\b(?:Private|Mixed|Shared) (?:bots?|modes?)\b|\bMixed\b|\bWho sees what\b|\bmodes? for new bots\b/u, "a bot's mode, and the home's mode for new bots"],
  [/\bShared tabs?\b|\bYou only\b/u, "Shared tabs and You only"],
  // Rooms are the new model's shared chats (D-117: Rooms, People and Bots), so only the old group chats are refused here.
  [/\bgroup chats?\b/iu, "group chats"],
  [/\b(?:your|their|my) own chats?\b/iu, "a person's own chat"],
  [/\bprivate connectors?\b/iu, "private connectors"],
  [/\bDetails panel\b/u, "a bot's Details panel (its card on Team, or Chat details)"]
];

test("no help page speaks of the chat model chats replaced", () => {
  const found = [];
  for (const [slug, text] of pages) {
    for (const [pattern, what] of OLD_MODEL) {
      const match = pattern.exec(text);
      if (match) found.push(`${slug}: "${match[0]}", ${what}`);
    }
  }
  assert.deepEqual(found, []);
});

// The names Mercbot retired, which a page using them would send a reader looking for something that isn't there. The
// release notes tell what each was renamed to, so they alone keep them.
const RETIRED_NAMES = [
  [/(?<!Bot)App Center\b/u, "App Center (now BotApp Center)"],
  [/\bGet apps\b/u, "Get apps (now Get BotApps)"],
  [/\bready-made teams?\b/iu, "ready-made teams (now ready-made sets)"],
  [/\bTake control\b/u, "Take control (now Take over)"],
  [/\bin the cloud\b/iu, "a computer in the cloud (a chat's computer is the copy's own)"],
  [/\bown AI service\b/iu, "Mercbot's own AI service (the AI runs on the copy's provider keys)"],
  [/\bContent calendar\b/u, "Content calendar (now Publishing desk)"],
  // The normal-mode cleanup's one name for each thing (help/WRITING.md lists them). A Public or Private chat as a kind
  // is a room; "private chat", lower-case, stays the name of a chat between one person and one bot, or two people.
  [/\bPublic chats?\b/u, "Public chat (now Public room)"],
  [/\bPrivate chats?\b/u, "Private chat as a kind (now Private room; a one-to-one chat is a private chat)"],
  [/\bdirect (?:chat|message)s?\b/iu, "direct chat (now private chat)"],
  [/\bgallery\b/iu, "the template gallery (now Mercbot's templates, or your home's templates)"],
  [/\bMercbot's library\b/u, "Mercbot's library (now Mercbot's templates)"],
  [/\bConnect apps\b/u, "Connect apps (now Connect accounts)"],
  [/\bApp templates\b/u, "App templates (now ready-made apps)"],
  // GitHub's own tools keep the word: "List automation runs" and "Re-run automation" (plugins/github/plugin.json).
  [/(?<!\bre-run )\bautomations?\b(?! runs?\b)/iu, "automations (now app jobs, or recurring tasks)"]
];

test("no help page uses a name Mercbot retired, except the release notes that record the change", () => {
  const found = [];
  for (const [slug, text] of pages) {
    if (slug === "release-notes") continue;
    for (const [pattern, what] of RETIRED_NAMES) {
      const match = pattern.exec(text);
      if (match) found.push(`${slug}: "${match[0]}", ${what}`);
    }
  }
  assert.deepEqual(found, []);
});

// How the pages write what a reader looks for on screen (help/WRITING.md, UI pass): a way through the menus is each
// item bold, joined by arrows, `**Settings** → **Files**`, never a `>` or one bold run holding the arrow; an
// example address is code, so the help centre never makes it a live link (its Markdown links bare addresses); and the
// list of other pages a page ends with is its "Related pages".
/** Each line's bold runs, outside code. */
const boldRuns = (line) => line.replace(/`[^`]*`/gu, "").split("**").filter((_, at) => at % 2 === 1);

test("a way through the menus is each item bold, joined by arrows", () => {
  const found = [];
  for (const [slug, text] of pages) {
    text.split("\n").forEach((line, at) => {
      if (/\*\*\s*>\s*\*\*/u.test(line.replace(/`[^`]*`/gu, ""))) found.push(`${slug}:${at + 1} joined by >`);
      for (const run of boldRuns(line)) if (/\S\s*→\s*\S/u.test(run)) found.push(`${slug}:${at + 1} **${run}** in one bold run`);
    });
  }
  assert.deepEqual(found, []);
});

test("an example address is code, never a live link", () => {
  const found = [];
  for (const [slug, text] of pages) {
    text.split("\n").forEach((line, at) => {
      const prose = line.replace(/`[^`]*`/gu, "");
      for (const [address] of prose.matchAll(/[\w.+-]*@?[\w.-]*\bexample\.(?:com|org|net)\S*/gu)) found.push(`${slug}:${at + 1} ${address}`);
    });
  }
  assert.deepEqual(found, []);
});

test("a page that ends with links to other pages heads them Related pages", () => {
  const found = [];
  for (const [slug, text] of pages) {
    const sections = text.split(/^## /mu);
    const [heading, ...body] = sections.at(-1).split("\n");
    const lines = body.filter((line) => line.trim());
    if (lines.length && lines.every((line) => /^- \[[^\]]+\]\(\/help\//u.test(line)) && heading.trim() !== "Related pages") found.push(`${slug}: ## ${heading}`);
  }
  assert.deepEqual(found, []);
});

// What the pages promise, held to what Mercbot does (the deep review, 2026-12-11). A claim the app stopped making, kept
// in a page, sends a reader looking for what isn't there; the release notes alone keep the history.
const STALE_CLAIMS = [
  [/\b(?:run|runs|working) on Mercbot's servers?\b/iu, "bots' work runs where Mercbot runs, on a person's own copy their computer (help/WRITING.md)"],
  [/\bonly once you write there\b|\bwriting (?:in it |there )?joins\b/iu, "opening a Public room joins it (D-125)"],
  [/\bPins are personal\b|\bEach person pins\b/iu, "the sidebar's pinned apps are the home's, pinned by its owners and admins (D-35, amended 2026-12-07)"],
  [/\bSaved passwords can't be shown\b/iu, "everyone in the home shows a vault item's values with its eye button (D-263)"],
  [/\bstarts with two apps\b/iu, "every home starts with Contacts, To-dos and Calendar (D-277)"],
  [/\bIt gets its own reply once the bot has finished\b/iu, "a message sent while a bot works is heard after the step it's on (help/messaging.md, Change course mid-way)"],
  // Mail goes through Gmail, Outlook and Email (any provider) alike: a draft's Send, an app's email and its drafts'
  // files (mailTools.js MAIL, appMessages.js mailboxes, appConnected.js).
  [/\bGmail or Outlook mailbox(?:es)?\b|\bdraft in Gmail or Outlook\b|\bread mail in Gmail or Outlook\b/u, "a mailbox is Gmail, Outlook or Email (any provider)"],
  // Work another bot asked for only reads the chat's and the home's files, by its commands and every other tool alike
  // (fileStore.js `asked`, 403 files_asked_only_reads; D-112, 2026-12-12).
  [/\bread-only to its commands\b/u, "work another bot asked for only reads the chat's and the home's files, by any tool"],
  // A bot's Library lists its newest 400 things and every pinned one, and says when older ones are left out
  // (botLibrary.js MADE_READ, `older`).
  [/\bEverything a bot made is gathered\b|\beverything (?:that|the) bot made\b/u, "a bot's Library lists its newest things and every pinned one, and says when it leaves older ones out"],
  // The deep review of 2026-12-18, each held to the screen that does it.
  [/\btwo to a line\b/u, "pinned chats are one to a line, with a pin mark, dragged to reorder (MercbotChatList.vue)"],
  [/\bfirst time you write in a Public room\b/u, "the Public room note shows the first time you open one, until Got it (MercbotChatPanel.vue)"],
  [/\bwith \*\*Continue\*\*/u, "letting more people see a file is confirmed with Copy or Move (useFileTransfer.js)"],
  [/\bthree short slides introduce it\. Then you make your home\b/u, "a person makes their first home before the intro slides (MercbotFirstHome.vue, D-295)"],
  [/\bround \*\*\+\*\* button\b/u, "an app's add button is an extended one, + and its label (AppNode.vue fab)"],
  [/\bone week as a list\b/u, "on a phone a timeline shows one week and a month calendar the days with something, plus today (AppTimeline.vue, AppCalendar.vue)"],
  // A reply that failed offers Copy reference, the Ref its line shows, which the server logged the failure under
  // (messageMenus.js referenceOf); the request ID it copied before matched nothing on the server.
  [/\brequest IDs?\b/iu, "a reply that failed offers Copy reference, the Ref its line shows (messageMenus.js referenceOf)"],
  // The tutorial review of 2026-12-20. Bots add, change and remove connected contacts with contact_change
  // (contactTools.js), as the approvals table says; and changes that can be undone, such as sorting mail or editing a
  // Drive file, go ahead without a card (approvals.js decide), so connecting an app never promised a yes for everything.
  [/\bnever change your contacts\b/iu, "bots add, change and remove connected contacts (contactTools.js), asking as the approvals table says"],
  [/\bnothing (?:is|gets) changed or sent without a yes\b/iu, "changes that can be undone go ahead; what reaches other people or can't be undone asks (approvals.js decide)"],
  // Update all updates the apps that aren't forks, and shows only while one of those has an update (AppsHome.vue
  // canUpdateAll, D-221): a fork's update alone keeps its own Has updates, with no Update all.
  [/\*\*Update all\*\*[^.]*\bwhenever an app has an update\b/u, "Update all shows while an app you haven't changed has an update (AppsHome.vue canUpdateAll, D-221)"]
];

test("no help page keeps a claim the app stopped making", () => {
  const found = [];
  for (const [slug, text] of pages) {
    if (slug === "release-notes") continue;
    for (const [pattern, what] of STALE_CLAIMS) {
      const match = pattern.exec(text);
      if (match) found.push(`${slug}: "${match[0]}", ${what}`);
    }
  }
  assert.deepEqual(found, []);
});

test("Tools' action counts are each app's own", () => {
  const PLUGINS = { Gmail: "gmail", "Google Drive": "google-drive", OneDrive: "onedrive", Outlook: "outlook", GitHub: "github" };
  const line = pages.get("computer-and-apps").split("\n").find((text) => /^Once an app has a connected account/u.test(text));
  const said = Object.fromEntries([...line.matchAll(/\b(Gmail|Google Drive|OneDrive|Outlook|GitHub)(?: has)? (\d+)\b/gu)].map(([, name, count]) => [name, Number(count)]));
  const counted = Object.fromEntries(Object.entries(PLUGINS).map(([name, id]) => [
    name, JSON.parse(readFileSync(path.join(HELP, "../plugins", id, "plugin.json"), "utf8")).actions.length
  ]));
  assert.deepEqual(said, counted);
});

// The quick start's "Meet your first bot" lists each question the first bot's welcome asks an owner, in its words and in
// its order (onboarding.js: start, rename, tone-set), and no other.
test("the quick start quotes exactly the questions the first bot's welcome asks, in their order, and no other", async () => {
  const { ONBOARDING_STEPS } = await import("../../packages/bots/src/server/onboarding.js");
  const question = (step, context) => ONBOARDING_STEPS[step](context).messages.find((message) => message.kind === "choice").body.question;
  const questions = [
    question("start", { firstName: "Ann" }),
    question("rename", { chosenName: "Ada", askTone: true }),
    question("tone-set", { chosenTone: "Neutral", offerBots: true })
  ];
  const asked = [...pages.get("quick-start").matchAll(/^\d+\. It asks "([^"]+)"/gmu)].map(([, words]) => words);
  assert.deepEqual(asked, questions);
});

// The first home is asked one question at a time (MercbotFirstHome.vue steps): the person's name, where they are, how
// they use Mercbot on this device, the home's name and last its web address. Each page that tells the first visit says
// them in that order.
test("the first visit is told as the first-home screen asks it, in its order", () => {
  const ORDER = ["your name", "where you are", "how you want to use Mercbot", "the home's name", "web address"];
  const told = Object.fromEntries(["quick-start", "homes", "welcome"].map((slug) => {
    const line = pages.get(slug).split("\n").find((text) => text.includes("The first time you open Mercbot")) || "";
    return [slug, ORDER.map((words) => line.indexOf(words))];
  }));
  const ascending = (places) => places.every((at, index) => at >= 0 && (index === 0 || at > places[index - 1]));
  assert.deepEqual(Object.entries(told).filter(([, places]) => !ascending(places)).map(([slug]) => slug), []);
});

// Settings → General → Appearance (MercbotSettingsGeneral.vue) has a row for how the person uses Mercbot, which the
// account menu's Amazing! mode switches too, kept on this device (shellPreferences `mode`).
test("Settings' Appearance names how you use Mercbot, its two choices and the account menu's way to it", () => {
  const settings = pages.get("settings");
  for (const words of ["**How you use Mercbot:**", "**Amazing!**", "**Classic**", "**Amazing! mode**"]) {
    assert.ok(settings.includes(words), `settings names ${words}`);
  }
  const device = settings.split("\n").find((line) => /^Language, accent, time zone/u.test(line)) || "";
  assert.match(device, /how you use Mercbot/u);
});

// The help's example people have the neutral names it uses throughout (Anna, Ben, Priya, Sam, Pat), never a real
// person's first name it once used, the release notes too.
const REAL_NAMES = /\b(?:Julian|Tony)\b/u;
test("help examples use the help's own example names", () => {
  const found = [];
  for (const [slug, text] of pages) {
    const match = REAL_NAMES.exec(text);
    if (match) found.push(`${slug}: "${match[0]}"`);
  }
  assert.deepEqual(found, []);
});

// Mercbot's code, tests, docs and bot templates name their example people as the help does, never with those names:
// every text file of its own (hidden folders, such as the toolbox's, are others'), this file (which names them to look
// for) aside.
test("Mercbot's own files use the help's example names too", () => {
  const ROOT = path.join(HELP, "..");
  const SKIPPED = new Set(["node_modules", "dist", "data", "test-results"]);
  const TEXT = /\.(?:c?js|mjs|ts|vue|md|json|html|css|sh|txt|ya?ml)$/u;
  const self = fileURLToPath(import.meta.url);
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const at = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name) && !entry.name.startsWith(".")) walk(at);
      } else if (TEXT.test(entry.name) && at !== self && REAL_NAMES.test(readFileSync(at, "utf8"))) {
        found.push(path.relative(ROOT, at));
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(found.sort(), []);
});

test("the help says what a failure's reference is for, and how to copy it from a chat (D-312)", () => {
  const page = read("troubleshooting.md");
  const section = page.slice(page.indexOf(`### "Something went wrong on Mercbot's side"`));
  assert.deepEqual(
    [/Ref A7K2/u.test(section), /\*\*Copy reference\*\*/u.test(section), /its reference \(such as \*\*Ref A7K2\*\*\)/u.test(page)],
    [true, true, true]
  );
});

// The shortcut sheet (Ctrl+/) and the help's table list the same keys, and the help says what the compact sidebar is
// (shortcuts.js toggleCompact, useShellLayout.js, shellGeometry.js: the rail).
test("the help's keyboard shortcuts are the shortcut sheet's, and it says what Ctrl+B's compact sidebar is", async () => {
  const { SHORTCUT_GROUPS } = await import("../../src/components/mercbot/shortcuts.js");
  const page = pages.get("messaging");
  const section = page.slice(page.indexOf("## Keyboard shortcuts"), page.indexOf("\n## ", page.indexOf("## Keyboard shortcuts") + 1));
  const keys = SHORTCUT_GROUPS.flatMap((group) => group.items.flatMap((item) => item.keys.map((combo) => combo.join("+").replace("1…9", "1 to 9"))));
  assert.deepEqual(keys.filter((combo) => !section.includes(combo)), []);
  assert.match(section, /^\*\*Ctrl\+B\*\* narrows the sidebar to a rail\b/mu);
});
