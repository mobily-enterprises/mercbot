import { computed, ref, watch } from "vue";
import extensions from "./extensions.js";
import { EVERYONE_SECTIONS, listedSections } from "./settingsSections.js";

/**
 * The shell's dialogs and Settings' address: ?settings=<section> opens that section of Settings (a link in an email, back
 * from another site, a reload) and names the section shown for as long as Settings is open, so a reload or a shared
 * link comes back to it; another section names itself in place, and closing Settings takes it out. A bare ?settings (or
 * one naming no section Settings has) is All settings, the list of sections with none chosen. A bot's Recurring tasks
 * (&bot=<id>) is read once and left out of the address.
 * A section a copy built on Mercbot adds for some people (extensions.js settingsSections with `visible`) opens by name,
 * by its address and from the search palette when its `visible` answers yes, and is All settings when it answers no or
 * fails. `settingsSections` are the ones the palette offers: everyone's, and those whose `visible` answered yes, asked
 * the first time the palette opens.
 * @param {{
 *   route: import("vue-router").RouteLocationNormalizedLoaded,
 *   router: import("vue-router").Router,
 *   paletteOpen?: import("vue").Ref<boolean>
 * }} options
 */
export function useShellDialogs({ route, router, paletteOpen = ref(false) }) {
  const shortcutsOpen = ref(false);
  // Settings: opens on All settings ("", its list of sections) unless a section is asked for (the owner, 7 Dec: General
  // hid the list on a phone, and the list is what a person opening Settings comes to choose from).
  const settingsOpen = ref(false);
  const settingsSection = ref("");
  // The bot Recurring tasks shows only (a bot's card's link, or ?settings=recurring-tasks&bot=<id>), or none (D-132).
  const settingsTaskBot = ref("");

  // The added sections not for everyone: each asked as Settings asks it, once, the first time something here needs its
  // answer; one whose answer failed counts as no and is asked again the next time.
  const shown = ref(new Set());
  const answers = new Map();
  function ask(entry) {
    if (!answers.has(entry.value)) {
      const answer = entry.visible().then(
        (yes) => {
          if (yes) shown.value = new Set([...shown.value, entry.value]);
          return Boolean(yes);
        },
        () => {
          answers.delete(entry.value);
          return false;
        }
      );
      answers.set(entry.value, answer);
    }
    return answers.get(entry.value);
  }
  const settingsSections = computed(() => listedSections(extensions.settingsSections, shown.value));
  watch(paletteOpen, (open) => {
    if (open) for (const entry of extensions.settingsSections) if (entry.visible) ask(entry);
  });

  function openSettings(section = "", { bot = "" } = {}) {
    const everyone = EVERYONE_SECTIONS.some((entry) => entry.value === section);
    const asked = everyone ? null : extensions.settingsSections.find((entry) => entry.value === section && entry.visible);
    settingsSection.value = everyone || asked ? section : "";
    settingsTaskBot.value = bot ? String(bot) : "";
    settingsOpen.value = true;
    // Shown as asked for meanwhile (Settings lists it once its own answer comes); All settings if the answer is no,
    // unless the person has chosen another section since.
    if (asked) ask(asked).then((yes) => {
      if (!yes && settingsSection.value === section) settingsSection.value = "";
    });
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
  return { shortcutsOpen, settingsOpen, settingsSection, settingsTaskBot, settingsSections, openSettings, aboutOpen, findOpen };
}
