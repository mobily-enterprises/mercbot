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

// Paths of Mercbot itself, outside the help centre, that a page may link to: the template gallery, and the apps tour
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
  [/\bContent calendar\b/u, "Content calendar (now Publishing desk)"]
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
