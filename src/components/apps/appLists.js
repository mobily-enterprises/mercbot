// An app's lists with headings and swipe, and its Settings screens (D-165, D-168): the pure pieces the screen's parts use.

/** The heading of rows with no value under their list's `groupBy`. */
const OTHER_HEADING = "Other";

/**
 * A list's rows under a heading per value (`headingOf(row)`, as words): the headings in the order their first rows
 * come, each with its rows in their own order, and rows with no value last, under "Other" (with the rows whose value is
 * Other itself, so one heading never shows twice). With an `order` (formulas.js headingOrder, a date's bands), its
 * headings come in that order instead, and any it doesn't name after them, in their first rows' order.
 * @param {Array<Record<string, any>>} rows
 * @param {(row: Record<string, any>) => unknown} headingOf
 * @param {readonly string[] | null} [order]
 * @returns {Array<{ heading: string, rows: Array<Record<string, any>> }>}
 */
export function groupRows(rows, headingOf, order = null) {
  const groups = new Map();
  const other = [];
  for (const row of rows) {
    const value = headingOf(row);
    const heading = value === null || value === undefined ? "" : String(value).trim();
    if (!heading) {
      other.push(row);
      continue;
    }
    if (!groups.has(heading)) groups.set(heading, []);
    groups.get(heading).push(row);
  }
  if (order) {
    const place = (heading) => (order.includes(heading) ? order.indexOf(heading) : order.length);
    const ordered = [...groups].sort(([a], [b]) => place(a) - place(b));
    groups.clear();
    for (const [heading, grouped] of ordered) groups.set(heading, grouped);
  }
  if (!other.length) return [...groups].map(([heading, grouped]) => ({ heading, rows: grouped }));
  const named = groups.get(OTHER_HEADING) || [];
  groups.delete(OTHER_HEADING);
  return [...[...groups].map(([heading, grouped]) => ({ heading, rows: grouped })), { heading: OTHER_HEADING, rows: [...named, ...other] }];
}

/** How far left a row is swiped before letting go runs its swipe, in px. */
export const SWIPE_THRESHOLD = 80;
// How far a finger moves before the swipe is taken as across (a swipe) or down (the page scrolling), and how far the
// row follows it.
const SWIPE_SLOP = 8;
const SWIPE_FARTHEST = SWIPE_THRESHOLD * 2;

/**
 * A row under a moving finger, `dx` and `dy` px from where it touched: `axis` is "x" once the move is a swipe, "y" once
 * it's the page scrolling (then the row stays), null before either; `offset` is where the row is drawn (left only, at
 * most twice the threshold); `passed` is whether letting go now runs the swipe. `axis` given is the one already taken.
 * @param {{ dx: number, dy: number, axis?: "x" | "y" | null }} move
 */
export function swipeMove({ dx, dy, axis = null }) {
  const taken = axis || (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_SLOP ? null : Math.abs(dx) > Math.abs(dy) ? "x" : "y");
  const offset = taken === "x" ? Math.max(-SWIPE_FARTHEST, Math.min(0, dx)) : 0;
  return { axis: taken, offset, passed: offset <= -SWIPE_THRESHOLD };
}

/**
 * An app's navigation in two: its everyday screens (the phone's bottom bar, the rail wider) and its Settings, the items
 * marked `settings: true`, which the platform's Settings page lists (D-168).
 * @param {Array<{ screen: string, label: string, icon?: string, settings?: boolean }>} items
 */
export function navigationParts(items = []) {
  return { everyday: items.filter((item) => item.settings !== true), settings: items.filter((item) => item.settings === true) };
}
