import { ref, watch } from "vue";
import { EVERYONE_SECTIONS } from "./settingsSections.js";

/**
 * The shell's dialogs and Settings' address: ?settings=<section> opens that section of Settings (a link in an email, back
 * from another site, a reload) and names the section shown for as long as Settings is open, so a reload or a shared
 * link comes back to it; another section names itself in place, and closing Settings takes it out. A bare ?settings (or
 * one naming no section Settings has) is All settings, the list of sections with none chosen. A bot's Recurring tasks
 * (&bot=<id>) is read once and left out of the address.
 * @param {{
 *   route: import("vue-router").RouteLocationNormalizedLoaded,
 *   router: import("vue-router").Router
 * }} options
 */
export function useShellDialogs({ route, router }) {
  const shortcutsOpen = ref(false);
  // Settings: opens on All settings ("", its list of sections) unless a section is asked for (the owner, 7 Dec: General
  // hid the list on a phone, and the list is what a person opening Settings comes to choose from).
  const settingsOpen = ref(false);
  const settingsSection = ref("");
  // The bot Recurring tasks shows only (a bot's card's link, or ?settings=recurring-tasks&bot=<id>), or none (D-132).
  const settingsTaskBot = ref("");

  function openSettings(section = "", { bot = "" } = {}) {
    settingsSection.value = EVERYONE_SECTIONS.some((entry) => entry.value === section) ? section : "";
    settingsTaskBot.value = bot ? String(bot) : "";
    settingsOpen.value = true;
  }
  // The section the address names: null when it doesn't name Settings, "" for a bare ?settings (or ?settings=).
  const addressed = () => {
    const named = route.query.settings;
    if (named === undefined) return null;
    return typeof named === "string" ? named : "";
  };
  watch(addressed, (section) => {
    if (section === null || (settingsOpen.value && section === settingsSection.value)) return;
    openSettings(section, { bot: typeof route.query.bot === "string" ? route.query.bot : "" });
  }, { immediate: true });
  // The address follows Settings: its section while open (in place; All settings a bare ?settings), none once closed; a
  // bot it named is read already.
  watch([settingsOpen, settingsSection, () => route.query.settings, () => route.query.bot], ([open, section, named]) => {
    const { settings: _section, bot, ...rest } = route.query;
    if (open && (named !== (section || null) || bot)) router.replace({ query: { ...rest, settings: section || null } });
    else if (!open && named !== undefined) router.replace({ query: rest });
  }, { immediate: true });
  const aboutOpen = ref(false);
  const findOpen = ref(false);
  return { shortcutsOpen, settingsOpen, settingsSection, settingsTaskBot, openSettings, aboutOpen, findOpen };
}
