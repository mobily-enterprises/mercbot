import { icons } from "./icons.js";

// Mercbot's one font, the system UI stack, for body text and headings alike (docs/ui-style.md, section 2).
const SYSTEM_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, "DejaVu Sans", sans-serif';

// Mercbot's only theme facts. JSKIT's material-web generates the light and dark Material 3 schemes from the seed,
// Mercbot's link blue, whose scheme gives the #565F71 secondary Mercbot already showed. The open bot's colour still
// becomes the accent (useShellTheme), so `link` is the blue that stays whatever the accent is: links, switches that
// are on and a black bot's chosen options, with its four roles in both schemes. codeString and codeKeyword colour a
// code block's strings and keywords (richText.js) the same way, keeping their own hues. Bot, home and app colours and
// artwork are content, in palettes.js. icons.js holds the glyphs JSKIT's aliases lack. The system font is both of
// Material 3's typefaces, in place of JSKIT's Roboto Flex: each scheme declares them as --v-font-heading and
// --v-font-body wherever its class is (<v-app>, each dialog and menu, an app's own theme), so the page's text and
// Material 3's type classes read it in light and dark.
export const theme = {
  seed: "#0B6DD3",
  colors: {
    link: "#0B6DD3",
    codeString: { value: "#9E94D5", blend: false },
    codeKeyword: { value: "#B3003F", blend: false }
  },
  typography: { brand: SYSTEM_FONT, plain: SYSTEM_FONT },
  icons
};

/**
 * Vuetify's options with form fields' corners at the small radius, 8px (docs/ui-style.md, sections 4 and 6): JSKIT's
 * material-web leaves fields at Vuetify's 4px. Every text field, text area and select takes it; an app's fields take
 * their look's corner from its own theme (AppTheme.vue).
 * @param {{ defaults: Record<string, object> }} options createMaterialVuetifyOptions' answer
 */
export function withFieldCorners(options) {
  const corner = (name) => ({ ...options.defaults[name], rounded: "lg" });
  return {
    ...options,
    defaults: {
      ...options.defaults,
      VTextField: corner("VTextField"),
      VTextarea: corner("VTextarea"),
      VSelect: corner("VSelect"),
      VAutocomplete: corner("VAutocomplete"),
      VCombobox: corner("VCombobox")
    }
  };
}

/**
 * Vuetify's options with Your account drawn as Mercbot draws its own lists and forms (docs/ui-style.md, sections 2, 4
 * and 6): JSKIT's account settings take their parts' props from these named defaults. The person's name in the type of
 * the home's headers beside a 40px avatar, compact rows with plain icons and the 8px corners of the home's own rows,
 * and each section's form flat on the page under a plain icon and title.
 * @param {{ defaults: Record<string, object> }} options createMaterialVuetifyOptions' answer
 */
export function withAccountLook(options) {
  return {
    ...options,
    defaults: {
      ...options.defaults,
      AccountSettingsHeader: { avatarSize: 40, nameClass: "text-title-medium", emailClass: "text-body-medium" },
      AccountSettingsList: { density: "compact" },
      AccountSettingsListItem: { radius: 8, minHeight: 48, iconTile: false },
      AccountSettingsForm: { headingClass: "text-title-medium", iconTile: false, flat: true }
    }
  };
}
