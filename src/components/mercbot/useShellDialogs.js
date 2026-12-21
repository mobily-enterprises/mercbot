import { computed, ref, watch } from "vue";
import extensions from "./extensions.js";
import { EVERYONE_SECTIONS, listedSections } from "./settingsSections.js";

/**
 * The shell's dialogs and Settings' address: ?settings=<section> opens that section of Settings (a link in an email, back
 * from another site, a reload) and names the section shown for as long as Settings is open, so a reload or a shared
 * link comes back to it; another section names itself in place, and closing Settings takes it out. A bare ?settings (or
 * one naming no section Settings has) is All settings, the list of sections with none chosen. A bot's Recurring tasks
 * (&bot=<id>) and a chat's (&taskChat=<id>: `chat` names the open chat) are read once and left out of the address.
 * A section a copy built on Mercbot adds for some people (extensions.js settingsSections with `visible`) opens by name,
 * by its address and from the search palette when its `visible` answers yes, and is All settings when it answers no or
 * fails. `settingsSections` are the ones the palette offers: everyone's, and those whose `visible` answered yes, asked
 * the first time the palette opens.
 * Mercbot's own sections for the home's owners and admins (settingsSections.js `forManagers`) are offered to them alone,
 * once `manages` says the person is one; a member whose address or command names one gets All settings, as for a section
 * Settings doesn't have, also when `manages` answers after the address was read.
 * @param {{
 *   route: import("vue-router").RouteLocationNormalizedLoaded,
 *   router: import("vue-router").Router,
 *   paletteOpen?: import("vue").Ref<boolean>,
 *   manages?: import("vue").Ref<boolean | null>
 * }} options `manages`: whether the person manages the home, null while their homes haven't been read
 */
export function useShellDialogs({ route, router, paletteOpen = ref(false), manages = ref(null) }) {
  const shortcutsOpen = ref(false);
  // Settings: opens on All settings ("", its list of sections) unless a section is asked for (the owner, 7 Dec: General
  // hid the list on a phone, and the list is what a person opening Settings comes to choose from).
  const settingsOpen = ref(false);
  const settingsSection = ref("");
  // The bot Recurring tasks shows only (a bot's card's link, or ?settings=recurring-tasks&bot=<id>), or none (D-132).
  const settingsTaskBot = ref("");
  // The chat it shows only (a chat's details' link, or ?settings=recurring-tasks&taskChat=<id>), or none.
  const settingsTaskChat = ref("");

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
  const settingsSections = computed(() => listedSections(extensions.settingsSections, shown.value, manages.value === true));
  // Whether `section` is one of Mercbot's own for owners and admins and the person is known not to be one.
  const refused = (section) => manages.value === false && EVERYONE_SECTIONS.some((entry) => entry.value === section && entry.forManagers);
  watch(paletteOpen, (open) => {
    if (open) for (const entry of extensions.settingsSections) if (entry.visible) ask(entry);
  });

  function openSettings(section = "", { bot = "", chat = "" } = {}) {
    const everyone = EVERYONE_SECTIONS.some((entry) => entry.value === section) && !refused(section);
    const asked = everyone ? null : extensions.settingsSections.find((entry) => entry.value === section && entry.visible);
    settingsSection.value = everyone || asked ? section : "";
    settingsTaskBot.value = bot ? String(bot) : "";
    settingsTaskChat.value = chat ? String(chat) : "";
    settingsOpen.value = true;
    // Shown as asked for meanwhile (Settings lists it once its own answer comes); All settings if the answer is no,
    // unless the person has chosen another section since.
    if (asked) ask(asked).then((yes) => {
      if (!yes && settingsSection.value === section) settingsSection.value = "";
    });
  }
  // A member's section for owners and admins, opened before their homes were read, gives way to All settings.
  watch(manages, () => {
    if (refused(settingsSection.value)) settingsSection.value = "";
  });
  // The section the address names: null when it doesn't name Settings, "" for a bare ?settings (or ?settings=).
  const addressed = () => {
    const named = route.query.settings;
    if (named === undefined) return null;
    return typeof named === "string" ? named : "";
  };
  watch(addressed, (section) => {
    if (section === null || (settingsOpen.value && section === settingsSection.value)) return;
    const named = (key) => (typeof route.query[key] === "string" ? route.query[key] : "");
    openSettings(section, { bot: named("bot"), chat: named("taskChat") });
  }, { immediate: true });
  // While Settings is left for a place (leaveSettings), that place's navigation takes Settings out of the address.
  let leaving = false;
  // The address follows Settings: its section while open (in place; All settings a bare ?settings), none once closed; a
  // bot or chat it named is read already.
  watch([settingsOpen, settingsSection, () => route.query.settings, () => route.query.bot, () => route.query.taskChat], ([open, section, named]) => {
    const { settings: _section, bot, taskChat, ...rest } = route.query;
    if (open && (named !== (section || null) || bot || taskChat)) router.replace({ query: { ...rest, settings: section || null } });
    else if (!open && named !== undefined && !leaving) router.replace({ query: rest });
  }, { immediate: true });
  // Leaving Settings for a place it links to (a recurring task's chat or app): Settings closes and `go` opens the place,
  // whose own navigation takes Settings out of the address. Closing alone would put back the address under Settings while
  // that navigation is on its way, and the person would stay where they were. A place shown already loses it here.
  async function leaveSettings(go) {
    leaving = true;
    settingsOpen.value = false;
    try {
      await go();
    } finally {
      leaving = false;
      const { settings, bot: _bot, taskChat: _taskChat, ...rest } = route.query;
      if (!settingsOpen.value && settings !== undefined) router.replace({ query: rest });
    }
  }
  const aboutOpen = ref(false);
  const findOpen = ref(false);
  return {
    shortcutsOpen, settingsOpen, settingsSection, settingsTaskBot, settingsTaskChat, settingsSections, openSettings, leaveSettings, aboutOpen, findOpen
  };
}
