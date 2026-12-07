// The controls the apps tour's cards point at (D-278), found on the home's page or inside an app's frame (the same
// origin, D-185), where the page can read its document: by their `data-tour` name, or, for words an app shows (the event
// the person's bot added), by those words in that app's frame. Each is given with its box in the page's own pixels.

/** An element that takes room on the screen (not hidden, nor in a hidden frame), or null. */
const onScreen = (element) => {
  if (!element) return null;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 ? element : null;
};

/** A frame's document, or null for one the page can't read (another origin) or that hasn't loaded. */
function frameDocument(frame) {
  try {
    return frame.contentDocument;
  } catch {
    return null;
  }
}

/** The element's box in the page's pixels, through the frame it is in (null for the page's own). */
function boxOf(element, frame) {
  const box = element.getBoundingClientRect();
  const offset = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 };
  const left = box.left + offset.left + (frame?.clientLeft || 0);
  const top = box.top + offset.top + (frame?.clientTop || 0);
  return { element, frame, left, top, right: left + box.width, bottom: top + box.height, width: box.width, height: box.height };
}

const named = (root, name) => [...root.querySelectorAll(`[data-tour="${CSS.escape(name)}"]`)].find(onScreen) || null;

/** The page's shown frames with their documents. */
const shownFrames = (page) => [...page.querySelectorAll("iframe")].filter(onScreen).map((frame) => ({ frame, inside: frameDocument(frame) })).filter((each) => each.inside);

function byName(name, page) {
  const here = named(page, name);
  if (here) return boxOf(here, null);
  for (const { frame, inside } of shownFrames(page)) {
    const there = named(inside, name);
    if (there) return boxOf(there, frame);
  }
  return null;
}

/** The innermost element showing exactly `text` in app `slug`'s shown frame. */
function byWords({ frame: slug, text }, page) {
  const frame = named(page, `app-frame-${slug}`);
  const inside = frame && frameDocument(frame);
  if (!inside?.body) return null;
  const walker = inside.createTreeWalker(inside.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.textContent.trim() === text ? onScreen(node.parentElement) : null;
    if (element) return boxOf(element, frame);
  }
  return null;
}

/**
 * The first of a card's anchors on the screen, with its box, or null.
 * @param {(string | { frame: string, text: string })[]} anchors
 * @param {Document} [page]
 */
export function findAnchor(anchors, page = document) {
  for (const anchor of anchors) {
    const found = typeof anchor === "string" ? byName(anchor, page) : byWords(anchor, page);
    if (found) return found;
  }
  return null;
}

/**
 * The focus in the open chat's message box, its text kept and the caret at its end (the apps tour's Go to the message).
 * @param {Document} [page]
 */
export function focusMessageBox(page = document) {
  const box = named(page, "composer")?.querySelector("textarea");
  if (!box) return;
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
}

/**
 * Whether Ask <bot>'s chat is open in app `slug`'s frame (its button's aria-expanded), or null while the button isn't
 * on the screen.
 * @param {string} slug
 * @param {Document} [page]
 */
export function askOpen(slug, page = document) {
  const frame = named(page, `app-frame-${slug}`);
  const inside = frame && frameDocument(frame);
  const button = inside ? named(inside, "app-ask-bot") : null;
  return button ? button.getAttribute("aria-expanded") === "true" : null;
}
