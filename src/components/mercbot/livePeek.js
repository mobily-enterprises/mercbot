import { onScopeDispose, watch } from "vue";

// The small live picture of a chat's computer beside the chats (D-185, amended 2026-12-07): which corner of the chats it
// sits in, moved by dragging its bar or by its bar's arrow keys, and remembered in this tab; which chats had it open, so
// coming back to a chat shows it again; and what its screen costs while it's small: a lower picture quality, and no
// screen at all while the tab is hidden.

/** The corners, by where they are. */
export const PEEK_CORNERS = Object.freeze(["top-right", "top-left", "bottom-left", "bottom-right"]);
const CORNER_KEY = "mercbot.peek.corner";
const OPEN_KEY = "mercbot.peek.open";
// The most chats remembered as having it open: the latest.
const OPEN_KEPT = 50;

/**
 * The corner an arrow key moves it to from `corner`: Left and Right change its side, Up and Down its edge; any other key
 * leaves it where it is (null).
 * @param {string} corner
 * @param {string} key
 */
export function cornerAfterKey(corner, key) {
  const [edge, side] = corner.split("-");
  const moved = { ArrowLeft: [edge, "left"], ArrowRight: [edge, "right"], ArrowUp: ["top", side], ArrowDown: ["bottom", side] }[key];
  return moved ? moved.join("-") : null;
}

/** The corner nearest where it was dropped: the point `x`, `y` within a frame `width` by `height`. */
export function cornerAt(x, y, width, height) {
  return `${y < height / 2 ? "top" : "bottom"}-${x < width / 2 ? "left" : "right"}`;
}

/** The tab's session storage, or nothing where there's none (a page without one keeps nothing). */
function store() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

const read = (key) => {
  try {
    return JSON.parse(store()?.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
const write = (key, value) => {
  try {
    store()?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or refused: it's forgotten, and the defaults show next time.
  }
};

/** Where the small picture sits, as last moved in this tab: top right until it's moved. */
export function rememberedCorner() {
  const corner = read(CORNER_KEY);
  return PEEK_CORNERS.includes(corner) ? corner : "top-right";
}

/** @param {string} corner */
export const rememberCorner = (corner) => PEEK_CORNERS.includes(corner) && write(CORNER_KEY, corner);

/** Whether the chat had its computer's small picture open when it was last left in this tab. */
export function rememberedOpen(chatId) {
  const open = read(OPEN_KEY);
  return Array.isArray(open) && open.includes(String(chatId));
}

/** The chat has its computer's small picture open (`open`), or no longer. */
export function rememberOpen(chatId, open) {
  const key = String(chatId);
  const before = (Array.isArray(read(OPEN_KEY)) ? read(OPEN_KEY) : []).filter((id) => id !== key);
  write(OPEN_KEY, (open ? [...before, key] : before).slice(-OPEN_KEPT));
}

/**
 * What a computer's screen costs while it's the small picture (`small`): a lower picture quality from its screen server
 * (noVNC's quality 2 and compression 9 of 9, its own 6 and 2 full size), and, while the tab is `hidden`, no screen at all:
 * it's closed (`close`), so no picture is asked for, and opened again (`open`) once the tab shows. `screen()` is the
 * screen open now (noVNC's RFB), or null.
 * @param {{ small: import("vue").Ref<boolean>, hidden: import("vue").Ref<boolean>, screen: () => object | null,
 *   close: () => void, open: () => void }} parts
 */
export function useSmallScreen({ small, hidden, screen, close, open }) {
  /** The quality the screen asks its server for: lower while it's small. */
  function quality(rfb) {
    rfb.qualityLevel = small.value ? 2 : 6;
    rfb.compressionLevel = small.value ? 9 : 2;
  }
  const stop = watch([small, hidden], ([isSmall, isHidden], [wasSmall, wasHidden] = [false, false]) => {
    const rfb = screen();
    if (rfb) quality(rfb);
    const away = isSmall && isHidden;
    const wasAway = wasSmall && wasHidden;
    if (away && !wasAway) close();
    else if (!away && wasAway) open();
  });
  onScopeDispose(stop);
  return { quality };
}
