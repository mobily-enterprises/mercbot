// The help centre's search over every page (HelpCentre.vue): titles count most, then headings, then the text, with a
// snippet. What a search reads of a page, its lower-case text, title and headings, is made once when the pages are read
// (searchablePage), so a keystroke only looks through it: lower-casing the half a megabyte of help on every key made
// typing lag on a phone.

// A line ends where a heading line's `.` stops matching: at \n, \r, U+2028 or U+2029.
const LINE_BREAK = new RegExp(`[\\n\\r${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]`, "u");
// A Markdown heading's marks: one or more # and a space, at the start of a line.
const HEADING_MARKS = /^#+ /u;
// A page's own words found more often than this add nothing more to its score.
const MOST_COUNTED = 5;

/**
 * A page as the search reads it: its lower-case text and title, and each heading's words after its # marks.
 * @param {{ slug: string, title: string, text: string }} page
 */
export function searchablePage(page) {
  const lower = page.text.toLowerCase();
  const headings = lower.split(LINE_BREAK).flatMap((line) => {
    const marks = HEADING_MARKS.exec(line);
    return marks ? [line.slice(marks[0].length)] : [];
  });
  return { ...page, lower, lowerTitle: page.title.toLowerCase(), headings };
}

/** How many times `word` is in `text`, one after another, counting at most MOST_COUNTED. */
function timesIn(text, word) {
  let times = 0;
  for (let at = text.indexOf(word); at !== -1 && times < MOST_COUNTED; at = text.indexOf(word, at + word.length)) times += 1;
  return times;
}

/**
 * The 8 pages that best match what's typed, each with its score and a snippet around the first word: a page has every
 * word in its text or title; each word scores 10 in its title, 3 for each heading that has it and 1 for each time in the
 * text (up to 5).
 * @param {string} query
 * @param {Array<ReturnType<typeof searchablePage>> | null} pages
 */
export function searchHelp(query, pages) {
  const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  if (!words.length || !pages) return [];
  return pages.map((entry) => {
    const text = entry.lower;
    if (!words.every((word) => text.includes(word) || entry.lowerTitle.includes(word))) return null;
    const score = words.reduce((sum, word) => sum
      + (entry.lowerTitle.includes(word) ? 10 : 0)
      + entry.headings.filter((heading) => heading.includes(word)).length * 3
      + timesIn(text, word), 0);
    const at = text.indexOf(words[0]);
    const snippet = entry.text.slice(Math.max(0, at - 60), at + 120).replace(/[#*`[\]]/gu, "").replace(/\s+/gu, " ").trim();
    return { ...entry, score, snippet };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 8);
}
