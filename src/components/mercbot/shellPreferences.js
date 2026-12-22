import { reactive, watch } from "vue";

// Per-device shell choices that survive reloads: the sidebar, the details panel, the accent, the microphone, the
// language, the time zone, the voice, the width of the app beside the chats, the sidebar's sections folded in each home, whether the first-time notice about
// public rooms was dismissed here, how many rooms were entered here, whether BotApp Center's "Create an app" explanation was read here, when this device was last seen, and whether the
// account's time zone and each home's apps' zone were checked here against the person's (browserTimeZone.js).
const STORAGE_KEY = "mercbot.shell";
const DEFAULTS = Object.freeze({
  compact: false,
  sidebarWidth: 280,
  detailsOpen: false,
  detailsWidth: 320,
  // The app kept beside the chats (D-185, D-202).
  dockWidth: 440,
  accent: "bot",
  hiddenExpanded: false,
  archivedExpanded: false,
  // Each home's folded sidebar sections, by the home's slug: { rooms, people, bots }, each true while folded.
  folded: {},
  detailsTab: "details",
  // Settings: kept on this device and sent with each request that needs them.
  spellcheck: true,
  microphoneId: "",
  language: "system",
  timeZone: "auto",
  // Voice conversation choices from the call bar's settings.
  voiceName: "",
  voiceRate: 1,
  publicNoticeSeen: false,
  appsIntroSeen: false,
  accountZoneChecked: false,
  // The homes, by slug, whose apps' time zone this device's owner or admin checked.
  homeZonesChecked: {},
  // How this person uses Mercbot on this device (amazing mode, D-322): "amazing" or "classic", "" until the setup asks.
  mode: "",
  // How many times a room was entered on this device (amazing mode, morph.js), counted until entering one takes the
  // short version.
  roomEntries: 0,
  // How many times Mercbot said "tap me" on this device (amazing mode, amazingMenu.js), on his first appearances.
  mercbotTapHints: 0,
  // Whether a room's things glinted in turn here already, showing what can be tapped (amazing mode, firstLookHints.js).
  firstLookSeen: false,
  // When this device was last seen (ms), noted while the page is in sight (amazing mode's While you were away,
  // useWhileAway.js); 0 before its first visit.
  lastSeen: 0
});

function readStored() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const stored = typeof window === "undefined" ? {} : readStored();

// readable-check: allow module-state - shared resource: the shell, its panels and Settings read and change one set of the person's preferences
export const shellPreferences = reactive({
  compact: typeof stored.compact === "boolean" ? stored.compact : DEFAULTS.compact,
  sidebarWidth: Number(stored.sidebarWidth) || DEFAULTS.sidebarWidth,
  detailsOpen: typeof stored.detailsOpen === "boolean" ? stored.detailsOpen : DEFAULTS.detailsOpen,
  detailsWidth: Number(stored.detailsWidth) || DEFAULTS.detailsWidth,
  dockWidth: Number(stored.dockWidth) || DEFAULTS.dockWidth,
  accent: stored.accent === "black" ? "black" : DEFAULTS.accent,
  hiddenExpanded: stored.hiddenExpanded === true,
  archivedExpanded: stored.archivedExpanded === true,
  folded: stored.folded && typeof stored.folded === "object" && !Array.isArray(stored.folded) ? stored.folded : {},
  detailsTab: ["details", "files", "library", "computer"].includes(stored.detailsTab) ? stored.detailsTab : DEFAULTS.detailsTab,
  spellcheck: stored.spellcheck !== false,
  microphoneId: typeof stored.microphoneId === "string" ? stored.microphoneId : DEFAULTS.microphoneId,
  language: typeof stored.language === "string" && stored.language ? stored.language : DEFAULTS.language,
  timeZone: typeof stored.timeZone === "string" && stored.timeZone ? stored.timeZone : DEFAULTS.timeZone,
  voiceName: typeof stored.voiceName === "string" ? stored.voiceName : DEFAULTS.voiceName,
  voiceRate: [0.8, 1, 1.25, 1.5].includes(stored.voiceRate) ? stored.voiceRate : DEFAULTS.voiceRate,
  publicNoticeSeen: stored.publicNoticeSeen === true,
  appsIntroSeen: stored.appsIntroSeen === true,
  accountZoneChecked: stored.accountZoneChecked === true,
  homeZonesChecked: stored.homeZonesChecked && typeof stored.homeZonesChecked === "object" && !Array.isArray(stored.homeZonesChecked) ? stored.homeZonesChecked : {},
  mode: ["amazing", "classic"].includes(stored.mode) ? stored.mode : DEFAULTS.mode,
  roomEntries: Number.isInteger(stored.roomEntries) && stored.roomEntries > 0 ? stored.roomEntries : DEFAULTS.roomEntries,
  mercbotTapHints: Number.isInteger(stored.mercbotTapHints) && stored.mercbotTapHints > 0 ? stored.mercbotTapHints : DEFAULTS.mercbotTapHints,
  firstLookSeen: stored.firstLookSeen === true,
  lastSeen: Number.isFinite(stored.lastSeen) && stored.lastSeen > 0 ? stored.lastSeen : DEFAULTS.lastSeen
});

// The language and time zone in use: the chosen ones, or the browser's.
export function currentLanguage() {
  return shellPreferences.language === "system" ? navigator.language || "en" : shellPreferences.language;
}

export function detectedTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function currentTimeZone() {
  return shellPreferences.timeZone === "auto" ? detectedTimeZone() : shellPreferences.timeZone;
}

if (typeof window !== "undefined") {
  watch(shellPreferences, (value) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch {
      // Storage can be unavailable (private mode); choices then last for this visit.
    }
  });
}
