// Swiping the phone's chat drawer closed (MercbotDrawer.vue): a touch that moves this far is a swipe, not a tap.
export const SWIPE_START_PX = 10;

/**
 * Whether a swipe that ended `dragged` pixels toward the drawer's edge (negative: left) after `ms` milliseconds closes
 * the drawer, `width` pixels wide: past a third of it, or a quick flick of more than 24 pixels. Anything less springs
 * back, so a finger that only wobbles leaves the drawer open.
 * @param {{ dragged: number, width: number, ms: number }} swipe
 */
export function swipeCloses({ dragged, width, ms }) {
  const distance = -dragged;
  if (distance <= 0) return false;
  if (distance > width / 3) return true;
  return distance > 24 && distance / Math.max(ms, 1) > 0.5;
}

/**
 * Whether a swipe toward the right over the chat, `dragged` pixels (positive: right) after `ms` milliseconds, opens the
 * closed drawer (D-207): as a swipe closes it, past a third of `width` or a quick flick.
 * @param {{ dragged: number, width: number, ms: number }} swipe
 */
export function swipeOpens({ dragged, width, ms }) {
  return swipeCloses({ dragged: -dragged, width, ms });
}

/**
 * Whether `element`, or one around it up to `stop`, scrolls sideways (a wide table, a row of chips): a swipe that starts
 * there is that scroll's, not the drawer's.
 * @param {Element | null} element
 * @param {Element} stop
 * @param {(element: Element) => { overflowX: string }} styleOf
 */
export function scrollsSideways(element, stop, styleOf = (target) => getComputedStyle(target)) {
  for (let at = element; at && at !== stop; at = at.parentElement) {
    if (at.scrollWidth > at.clientWidth + 1 && ["auto", "scroll"].includes(styleOf(at).overflowX)) return true;
  }
  return false;
}
