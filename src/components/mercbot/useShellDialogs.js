import { ref, watch } from "vue";
import { EVERYONE_SECTIONS } from "./settingsSections.js";

/**
 * The shell's dialogs and Settings' address: ?settings=<section> opens that section of Settings (a link in an email, back
 * from another site, a reload) and names the section shown for as long as Settings is open, so a reload or a shared
 * link comes back to it; another section names itself in place, and closing Settings takes it out. A bot's Recurring
 * tasks (&bot=<id>) is read once and left out of the address.
 * @param {{
 *   route: import("vue-router").RouteLocationNormalizedLoaded,
 *   router: import("vue-router").Router
 * }} options
 */
export function useShellDialogs({ route, router }) {
  const shortcutsOpen = ref(false);
  // Settings: opens on General unless a section is asked for.
  const settingsOpen = ref(false);
  const settingsSection = ref("general");
  // The bot Recurring tasks shows only (a bot's card's link, or ?settings=recurring-tasks&bot=<id>), or none (D-132).
  const settingsTaskBot = ref("");

  function openSettings(section = "general", { bot = "" } = {}) {
    settingsSection.value = EVERYONE_SECTIONS.some((entry) => entry.value === section) ? section : "general";
    settingsTaskBot.value = bot ? String(bot) : "";
    settingsOpen.value = true;
  }
  const addressed = () => (typeof route.query.settings === "string" ? route.query.settings : "");
  watch(addressed, (section) => {
    if (!section || (settingsOpen.value && section === settingsSection.value)) return;
    openSettings(section, { bot: typeof route.query.bot === "string" ? route.query.bot : "" });
  }, { immediate: true });
  // The address follows Settings: its section while open (in place), none once closed; a bot it named is read already.
  watch([settingsOpen, settingsSection, addressed, () => route.query.bot], ([open, section, named]) => {
    const { settings: _section, bot, ...rest } = route.query;
    if (open && (named !== section || (bot && named))) router.replace({ query: { ...rest, settings: section } });
    else if (!open && named) router.replace({ query: rest });
  }, { immediate: true });
  const aboutOpen = ref(false);
  const findOpen = ref(false);
  return { shortcutsOpen, settingsOpen, settingsSection, settingsTaskBot, openSettings, aboutOpen, findOpen };
}
