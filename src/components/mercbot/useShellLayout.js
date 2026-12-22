import { computed, ref, watch } from "vue";
import { useDisplay } from "vuetify";
import {
  DETAILS_CLOSE_WIDTH,
  DETAILS_MAX,
  DETAILS_MIN,
  DOCK_MAX,
  DOCK_MIN,
  SIDEBAR_COLLAPSE_X,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  clamp,
  computeShellGeometry
} from "./shellGeometry.js";
import { shellPreferences } from "./shellPreferences.js";

/**
 * The shell's layout: the columns' sizes for the window, the details panel docked or floating, resizing either side,
 * the app kept beside the chat (D-185, D-202), and the phone's bot drawer.
 * @param {{ dockOpen?: () => boolean }} [options] whether an app is kept beside the chats
 */
export function useShellLayout({ dockOpen = () => false } = {}) {
  const display = useDisplay();
  // Amazing mode (D-322) shows no details: Classic's open panel stays as it was left, for Classic.
  const amazing = () => shellPreferences.mode === "amazing";
  const geometry = computed(() => computeShellGeometry({
    viewportWidth: display.width.value,
    compact: shellPreferences.compact,
    sidebarWidth: shellPreferences.sidebarWidth,
    detailsOpen: shellPreferences.detailsOpen,
    detailsWidth: shellPreferences.detailsWidth,
    dockOpen: dockOpen(),
    dockWidth: shellPreferences.dockWidth,
    amazing: amazing()
  }));

  // Details in a window too narrow to dock it is hidden there: asking for it explicitly slides it
  // over the chat instead, so the click always shows something. A docked panel that the window
  // narrows away still hides; widening docks a floating one.
  const detailsFloating = ref(false);
  const detailsShown = computed(() => !amazing() && (geometry.value.detailsVisible || (detailsFloating.value && shellPreferences.detailsOpen)));
  watch(() => geometry.value.detailsVisible, (docked) => {
    if (docked) detailsFloating.value = false;
  });

  // Asked for in amazing mode (its shortcut, the palette, a member's card), nothing opens and Classic's panel is left as it was.
  function showDetails() {
    if (amazing()) return;
    shellPreferences.detailsOpen = true;
    detailsFloating.value = !geometry.value.detailsVisible;
  }

  function closeDetails() {
    shellPreferences.detailsOpen = false;
    detailsFloating.value = false;
  }

  // On a phone the bot list is a drawer over the chat, opened from the top left (D-36 UX bar).
  const drawerOpen = ref(false);
  watch(() => geometry.value.phone, (phone) => {
    if (!phone) drawerOpen.value = false;
  });

  function toggleCompact() {
    shellPreferences.compact = !shellPreferences.compact;
  }

  function resizeSidebar({ x }) {
    if (x < SIDEBAR_COLLAPSE_X) {
      shellPreferences.compact = true;
      shellPreferences.sidebarWidth = SIDEBAR_MIN;
      return;
    }
    // Dragged out of the rail past where it collapses, the full sidebar comes back as wide as it was let go.
    shellPreferences.compact = false;
    shellPreferences.sidebarWidth = clamp(Math.round(x) + 1, SIDEBAR_MIN, SIDEBAR_MAX);
  }

  function resizeDetails({ x }) {
    const width = Math.max(512, display.width.value) - Math.round(x);
    if (width < DETAILS_CLOSE_WIDTH) {
      shellPreferences.detailsOpen = false;
      shellPreferences.detailsWidth = DETAILS_MIN;
      return;
    }
    shellPreferences.detailsWidth = clamp(width, DETAILS_MIN, DETAILS_MAX);
  }

  // The app kept beside the chat, between the chat and the details: dragged by its left edge, never past its least or widest.
  function resizeDock({ x }) {
    const rightEdge = display.width.value - geometry.value.detailsWidth;
    shellPreferences.dockWidth = clamp(rightEdge - Math.round(x), DOCK_MIN, DOCK_MAX);
  }

  return { geometry, detailsShown, showDetails, closeDetails, drawerOpen, toggleCompact, resizeSidebar, resizeDetails, resizeDock };
}
