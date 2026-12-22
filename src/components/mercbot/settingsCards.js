// Settings in amazing mode (D-322, plan item 33): one card of drawn section tiles, each section opening as its own card
// under it, the cards stacked two deep (P2's stacking rule): the Settings card stays, dimmed and drawn smaller behind the
// section open, and on a phone the section's card carries a back chip naming it. A third card never stacks: choosing
// another tile while a section is open replaces that section's card. Classic keeps its Settings dialog
// (MercbotSettingsDialog.vue); the sections themselves are the same components in both.

/** The Settings card's own title, the one the back chip names. */
export const SETTINGS_CARD_TITLE = "Settings";

// Each of Mercbot's own sections' drawing on its tile (MercbotMenuArt.vue's kinds). A section a copy built on Mercbot
// adds is drawn as Settings' cog unless it names a drawing of its own (`art`).
const SECTION_ART = Object.freeze({
  general: "set-general",
  computer: "set-computer",
  permissions: "set-permissions",
  files: "set-files",
  website: "set-website",
  templates: "set-templates",
  "main-bot": "set-main-bot",
  "common-knowledge": "set-knowledge",
  "recurring-tasks": "set-tasks",
  vault: "set-vault",
  usage: "set-usage",
  link: "set-link",
  about: "set-about"
});

/** Every drawing a Settings tile can have (MercbotMenuArt.vue draws each). */
export const SETTINGS_ART_KINDS = Object.freeze([...new Set(Object.values(SECTION_ART))]);

/**
 * A section's drawing: its own, the one a copy's section names, else Settings' cog. A copy may give its section a
 * drawing of its own instead, a component (`settingsTiles`' `drawing`).
 * @param {{ value: string, art?: string | object }} section
 */
export const artFor = (section) => SECTION_ART[section.value] || (typeof section.art === "string" ? section.art : "settings");

/**
 * The Settings card's tiles: the sections Settings lists (settingsSections.js `listedSections`, so only those the person
 * may use), each with its title and drawing, the one open marked.
 * @param {ReadonlyArray<{ value: string, title: string, art?: string | object }>} sections
 * @param {string} open the section open, or ""
 */
export function settingsTiles(sections, open) {
  return sections.map((section) => ({
    value: section.value,
    title: section.title,
    art: artFor(section),
    drawing: section.art && typeof section.art !== "string" ? section.art : null,
    open: section.value === open
  }));
}

/**
 * The cards Settings shows, bottom first: none while it's closed; the Settings card; and, while a section it lists is
 * open, that section's card on it, never deeper. `back` is the title the top card's back chip names (the card beneath
 * it), on a phone only; `beneath` whether the Settings card is covered (dimmed and smaller).
 * @param {{ open: boolean, section: string, sections: ReadonlyArray<{ value: string, title: string }>, phone: boolean }} state
 */
export function settingsStack({ open, section, sections, phone }) {
  if (!open) return { cards: [], top: null, beneath: false, back: "" };
  const root = { value: "", title: SETTINGS_CARD_TITLE };
  const chosen = sections.find((entry) => entry.value === section) || null;
  const cards = chosen ? [root, { value: chosen.value, title: chosen.title }] : [root];
  const covered = cards.length > 1;
  return { cards, top: cards.at(-1), beneath: covered, back: covered && phone ? root.title : "" };
}

/**
 * The sections a copy built on Mercbot adds that are not for everyone (extensions.js `settingsSections` with `visible`),
 * each asked once whether the person sees it, as Settings opens; `yes` hears each one that answered yes. One whose answer
 * failed is asked again the next time (`asked` forgets it), as Classic's Settings does.
 * @param {ReadonlyArray<{ value: string, visible?: () => Promise<boolean> }>} added
 * @param {Set<string>} asked the ones asked already
 * @param {(value: string) => void} yes
 */
export function askAddedSections(added, asked, yes) {
  for (const entry of added) {
    if (!entry.visible || asked.has(entry.value)) continue;
    asked.add(entry.value);
    entry.visible().then(
      (shown) => {
        if (shown) yes(entry.value);
      },
      () => asked.delete(entry.value)
    );
  }
}
