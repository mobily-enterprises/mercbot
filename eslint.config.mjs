import { stripTypeScriptTypes } from "node:module";
import {
  baseConfig,
  clientFeaturesConfig,
  formatterConfig,
  nodeConfig,
  sizeLimitsConfig,
  typedFeaturesConfig,
  vueConfig,
  webConfig
} from "@jskit-ai/config-eslint/server";

// The browser specs (tests/e2e/*.ts) are TypeScript, which ESLint's own parser doesn't read: each is linted as the
// JavaScript Node runs it, its types stripped by Node itself (node:module's stripTypeScriptTypes), which leaves every
// line and column where it was, so a finding points at the spec's own text. Node still calls that function experimental
// and says so once a process; the lint's output stays the findings alone.
function withoutTypes(text) {
  const emitWarning = process.emitWarning;
  process.emitWarning = (warning, ...rest) => {
    if (!String(warning).includes("stripTypeScriptTypes")) emitWarning.call(process, warning, ...rest);
  };
  try {
    return stripTypeScriptTypes(text, { mode: "strip" });
  } finally {
    process.emitWarning = emitWarning;
  }
}
const typesStripped = {
  meta: { name: "mercbot/types-stripped" },
  preprocess: (text) => [{ text: withoutTypes(text), filename: "spec.js" }],
  postprocess: ([messages]) => messages
};

// The checks of https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features and
// https://mobily-enterprises.github.io/jskit-ai/guide/framework/client-features, as errors.
const SERVER_SOURCES = ["packages/*/src/server/**", "packages/*/src/shared/**", "server/**", "server.js"];
const CLIENT_SOURCES = ["packages/*/src/client/**", "src/**"];
// Files under 1200 lines and functions under 600 in all hand-written code, client and scripts included (rule 123, below).
const HAND_WRITTEN_SOURCES = ["packages/*/src/**", "src/**", "server/**", "server.js", "bin/**", "scripts/**", "config/**"];

// Every menu takes Mercbot's look, the popover (docs/ui-style.md, "Lists, chips, fields, tabs, menus"): a v-menu
// without content-class="mb-popover" draws Vuetify's default list, too big and unlike every other menu. Every form field
// is Vuetify's (section 6): a plain <input>, <textarea> or <select> is refused, but for the chat's composer and file
// pickers, each excused where it stands with its reason.
const MERCBOT_LOOK = [
  {
    selector: "VElement[name='v-menu']:not(:has(VStartTag > VAttribute[key.name='content-class'][value.value=/\\bmb-popover\\b/]))",
    message: 'A menu takes Mercbot\'s look: give the v-menu content-class="mb-popover" (docs/ui-style.md, menus).'
  },
  {
    selector: "VElement[rawName=/^(input|textarea|select)$/]",
    message: "A form field is Vuetify's: v-text-field, v-textarea or SelectField (outlined, comfortable), v-checkbox or v-radio-group (docs/ui-style.md, section 6). Only the chat composer and file pickers stay plain, excused with a reason."
  },
  // The same field drawn through <component>, its `is` naming it as words (:is="long ? 'textarea' : 'input'").
  {
    selector: "VElement[name='component'] > VStartTag > VAttribute[key.name='is'][value.value=/^(input|textarea|select)$/]",
    message: "A form field is Vuetify's, through <component> too: v-text-field, v-textarea or SelectField (docs/ui-style.md, section 6)."
  },
  {
    selector: "VElement[name='component'] > VStartTag > VAttribute[directive=true][key.argument.name='is'] Literal[value=/^(input|textarea|select)$/]",
    message: "A form field is Vuetify's, through <component> too: v-text-field, v-textarea or SelectField (docs/ui-style.md, section 6)."
  }
];

// Where Mercbot draws in its own look rather than an app's (src/components/apps' chrome around an app, its notices
// over one, and the chat's panel, details, timeline and Vault import), docs/ui-style.md's rules a template can break:
// weights of 400 and 600 only (section 2, WEIGHTS), a filled button is the shared pill and a setting's switch the shared one, a
// dialog is the shared frame, never a card of its own, and an icon button takes Vuetify's sizes (section 6). Look's
// preview of an app (in AppTheme) is the app's own look. The rules on a component's styles are its client tests'
// (appsChromeStyle.vitest.js, chatScreenStyles.vitest.js).
const OWN_LOOK_FILES = [
  ...["AppsHome", "AppsTable", "AppsTemplates", "AppsLook", "AppsScripts", "AppsActivity", "AppDetailsPanel", "AppLogic", "AppRenameDialog",
    "AppUpdateDialog", "AppIconPicker", "RecordDialog", "FieldRemoval", "ViewActions", "AppCopyUpdate", "AppNeedsAi", "AppFrame"]
    .map((name) => `src/components/apps/${name}.vue`),
  ...["MercbotChatPanel", "MercbotChatDetails", "MercbotTimeline", "MercbotVaultImport"].map((name) => `src/components/mercbot/${name}.vue`)
];
const NOT_IN_APP_LOOK = ":not(VElement[rawName='AppTheme'] *)";
// The weights' rule holds over every component of the apps area, an app's own parts too.
const WEIGHTS = {
  selector: "VAttribute[key.name='class'][value.value=/\\bfont-weight-(medium|bold)\\b/]",
  message: "Mercbot's components write weights of 400 and 600 only, never Vuetify's medium (500) or bold (700) (docs/ui-style.md, section 2)."
};
const OWN_LOOK = [
  {
    selector: `VElement[name='v-btn']${NOT_IN_APP_LOOK} > VStartTag > VAttribute[key.name='variant'][value.value=/^(flat|tonal|elevated)$/]`,
    message: "A filled button in Mercbot's own look is the shared pill (MercbotPill), never a flat, tonal or elevated v-btn (docs/ui-style.md, section 6)."
  },
  {
    selector: `VElement[name='v-btn']${NOT_IN_APP_LOOK} > VStartTag > VAttribute[directive=true][key.argument.name='variant'] Literal[value=/^(flat|tonal|elevated)$/]`,
    message: "A filled button in Mercbot's own look is the shared pill (MercbotPill), never a flat, tonal or elevated v-btn (docs/ui-style.md, section 6)."
  },
  {
    selector: "VElement[name='v-dialog'] > VElement[name='v-card']",
    message: "A dialog in Mercbot's own look is the shared frame (MercbotDialogFrame) or the shared confirmation, never a card of its own (docs/ui-style.md, section 6)."
  },
  {
    selector: "VElement[name='v-switch']",
    message: "A setting turns on and off with the shared switch (MercbotSwitch), never Vuetify's (docs/ui-style.md, section 6)."
  },
  {
    selector: "VElement[name='v-btn'] > VStartTag > VAttribute[key.name='size'][value.value=/^\\d+$/]",
    message: "An icon button takes Vuetify's sizes (small, default, large), never a fixed one (docs/ui-style.md, section 6)."
  }
];

export default [
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**", "test-results/**", "playwright-report/**", ".jskit/**", ".artifacts/**", ".tools/**", "artifacts/**", "tests/agent-evals/**/files/**",
      // An AI assistant's own scratch folders: never the app's code.
      ".claude/**", ".tmp-scripts/**"]
  },
  {
    files: ["src/pages/**/*.vue"],
    languageOptions: {
      globals: {
        definePage: "readonly"
      }
    }
  },
  { files: ["tests/e2e/**/*.ts"], processor: typesStripped },
  ...baseConfig,
  // The typed-features rules at error over every package's server and shared code.
  ...typedFeaturesConfig(SERVER_SOURCES),
  ...vueConfig,
  // The client-features rules at error over every client tree.
  ...clientFeaturesConfig(CLIENT_SOURCES),
  ...webConfig,
  ...nodeConfig,
  // JSKIT's one formatter config, over server and shared code (STYLE-ADDENDUM rules 91, 103 and 104).
  ...formatterConfig(SERVER_SOURCES),
  ...sizeLimitsConfig(HAND_WRITTEN_SOURCES),
  // A file may run to 1200 lines (JSKIT's maintainers agreed, 30 Nov): splitting one coherent module to fit 750 makes it
  // harder to read. Functions stay under 600 and lines under 140, as JSKIT's.
  {
    files: HAND_WRITTEN_SOURCES,
    rules: { "max-lines": ["error", { max: 1200 }] }
  },
  {
    files: ["src/**/*.vue", "packages/*/src/client/**/*.vue"],
    rules: { "vue/no-restricted-syntax": ["error", ...MERCBOT_LOOK] }
  },
  // A file's rules replace the ones above, so the apps area's and Mercbot's own look's come with the menus' and fields'.
  {
    files: ["src/components/apps/*.vue"],
    rules: { "vue/no-restricted-syntax": ["error", ...MERCBOT_LOOK, WEIGHTS] }
  },
  {
    files: OWN_LOOK_FILES,
    rules: { "vue/no-restricted-syntax": ["error", ...MERCBOT_LOOK, WEIGHTS, ...OWN_LOOK] }
  }
];
