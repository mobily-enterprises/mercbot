// The shell's layout rules: the sidebar, rail, chat and details columns and when each gives way (D-1).
export const SIDEBAR_MIN = 240;
export const SIDEBAR_MAX = 400;
export const SIDEBAR_COLLAPSE_X = 210;
const RAIL_WIDTH = 88;
const RAIL_FORCED_BELOW = 704;
export const DETAILS_MIN = 280;
export const DETAILS_MAX = 336;
export const DETAILS_CLOSE_WIDTH = 235;
// The app kept beside the chat (D-185, D-202): its least and widest.
export const DOCK_MIN = 360;
export const DOCK_MAX = 760;
const CHAT_MIN = 424;
const COLUMN_MAX = 960;
// Below this the window is a phone: the chat fills it, the bot list slides in as a drawer and
// the details open over the chat.
const PHONE_BELOW = 600;

/** Whether a window this wide is a phone's, as the shell lays it out. */
export const isPhoneWidth = (viewportWidth) => viewportWidth < PHONE_BELOW;

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// In amazing mode (D-322) the shell draws no sidebar and no details: the chat has the window, whatever Classic left open.
export function computeShellGeometry({ viewportWidth, compact, sidebarWidth, detailsOpen, detailsWidth, dockOpen = false, dockWidth = 0, amazing = false }) {
  if (isPhoneWidth(viewportWidth)) {
    return {
      phone: true,
      railForced: true,
      compact: false,
      sidebarWidth: Math.min(SIDEBAR_MAX, viewportWidth - 48),
      detailsVisible: false,
      detailsWidth: 0,
      dockVisible: false,
      dockWidth: 0,
      chatWidth: viewportWidth,
      columnWidth: viewportWidth - 24
    };
  }
  const railForced = viewportWidth < RAIL_FORCED_BELOW;
  const isCompact = railForced || compact;
  const sidebar = amazing ? 0 : isCompact ? RAIL_WIDTH : clamp(sidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX);
  const detailsVisible = !amazing && detailsOpen && viewportWidth - sidebar - DETAILS_MIN >= CHAT_MIN;
  const details = detailsVisible
    ? clamp(viewportWidth - sidebar - CHAT_MIN, DETAILS_MIN, clamp(detailsWidth, DETAILS_MIN, DETAILS_MAX))
    : 0;
  // The app kept beside the chat takes what the chat can spare past its least width, up to its own width; where even its least
  // doesn't fit, it floats over the chat instead.
  const spare = viewportWidth - sidebar - details - CHAT_MIN;
  const dockVisible = dockOpen && spare >= DOCK_MIN;
  const dock = dockVisible ? clamp(spare, DOCK_MIN, clamp(dockWidth, DOCK_MIN, DOCK_MAX)) : 0;
  const chat = viewportWidth - sidebar - details - dock;
  return {
    phone: false,
    railForced,
    compact: isCompact,
    sidebarWidth: sidebar,
    detailsVisible,
    detailsWidth: details,
    dockVisible,
    dockWidth: dock,
    chatWidth: chat,
    columnWidth: Math.min(COLUMN_MAX, chat - 32)
  };
}
