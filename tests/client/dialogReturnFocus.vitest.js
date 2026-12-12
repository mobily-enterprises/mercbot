import { readFileSync, readdirSync } from "node:fs";
import { parse } from "@vue/compiler-sfc";
import { nextTick, ref, toValue } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The shell's dialogs open from a model (a button's click, a shortcut, a link), so Vuetify, which gives focus back only
// to a dialog's own activator, leaves it on the page as one closes; each gives it back itself (useReturnFocus.js) to what
// had it as the dialog opened. There's no DOM here: the page's focus is a stand-in document's, and the opener and a
// dialog's controls are stand-in elements that take focus.
const page = { activeElement: null, body: { name: "body", isConnected: true, closest: () => null } };

/** A stand-in element that takes focus; `inDialog` if it's inside an open dialog's content. */
const element = (name, { inDialog = false } = {}) => ({
  name,
  isConnected: true,
  focus() { page.activeElement = this; },
  closest: () => (inDialog ? { name: "dialog" } : null)
});

beforeEach(() => {
  page.activeElement = page.body;
  vi.stubGlobal("document", page);
});

// Which dialogs give focus back, each with what says it's open (rendered only in a browser: the tests render none).
const used = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/useReturnFocus.js", () => ({ useReturnFocus: (open) => used.push(open) }));
const { useReturnFocus } = await vi.importActual("../../src/components/mercbot/useReturnFocus.js");

/** A dialog opened from `opener`, which has focus, whose Close takes focus as it opens. */
async function openedFrom(opener) {
  const open = ref(false);
  const dialog = bareMount({ setup: () => useReturnFocus(open), render: () => null });
  opener.focus();
  open.value = true;
  await nextTick();
  const close = element("Close", { inDialog: true });
  close.focus();
  return { open, close, unmount: dialog.unmount };
}

describe("a dialog the shell opens, as it closes", () => {
  it("gives focus back to what opened it, from inside the dialog", async () => {
    const plus = element("Add bots");
    const dialog = await openedFrom(plus);
    dialog.open.value = false;
    await nextTick();
    expect(page.activeElement?.name).toBe("Add bots");
    dialog.unmount();
  });

  it("gives focus back to what opened it when the page had taken it", async () => {
    const plus = element("Add bots");
    const dialog = await openedFrom(plus);
    page.activeElement = page.body;
    dialog.open.value = false;
    await nextTick();
    expect(page.activeElement?.name).toBe("Add bots");
    dialog.unmount();
  });

  it("leaves focus where it is when what opened it is no longer in the page", async () => {
    const plus = element("Add bots");
    const dialog = await openedFrom(plus);
    plus.isConnected = false;
    dialog.open.value = false;
    await nextTick();
    expect(page.activeElement?.name).toBe("Close");
    dialog.unmount();
  });

  it("leaves focus on the page's control the close put it on", async () => {
    const dialog = await openedFrom(element("Add bots"));
    element("Message box").focus();
    dialog.open.value = false;
    await nextTick();
    expect(page.activeElement?.name).toBe("Message box");
    dialog.unmount();
  });
});

// Each of the shell's dialogs gives focus back so, each watching whether it's open.
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: ref(1280), smAndDown: ref(false) }) }));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
const pending = () => new Promise(() => {});
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: new Proxy({}, { get: () => pending }), openSignIn: () => {} }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: new Proxy({}, { get: () => pending }) }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: new Proxy({}, { get: () => pending }), sleep: pending }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: new Proxy({}, { get: () => pending }) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: new Proxy({}, { get: () => pending }) }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => {
  const { computed } = await import("vue");
  return { ...(await original()), useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })), homes: computed(() => []), create: pending }) };
});
for (const heavy of ["MercbotSettingsGeneral", "MercbotSettingsUsage", "MercbotSettingsVault", "MercbotSettingsTemplates",
  "MercbotSettingsRecurringTasks", "MercbotSettingsPermissions", "MercbotSettingsMainBot", "MercbotSettingsFiles",
  "MercbotSettingsComputer", "MercbotSettingsCommonKnowledge", "MercbotSettingsAbout", "MercbotSettingsLink"]) {
  vi.doMock(`../../src/components/mercbot/${heavy}.vue`, () => ({ default: { render: () => null } }));
}

const DIALOGS = {
  MercbotNewBotDialog: { modelValue: true },
  MercbotNewChat: { choice: { kind: "public", name: "", problem: "" } },
  MercbotAppsModal: { modelValue: true, onFailure: () => {} },
  MercbotSettingsDialog: { modelValue: true },
  MercbotSearchPalette: { modelValue: true, chats: [] },
  MercbotNewHomeDialog: { open: true },
  MercbotInviteDialog: { modelValue: true },
  MercbotShortcutsDialog: { modelValue: true },
  MercbotDialogFrame: { open: true, title: "New record" }
};
// Loaded with the file (after the heavy settings panes' stand-ins above), so the test's time is only the mounts.
const LOADED = {};
for (const name of Object.keys(DIALOGS)) LOADED[name] = (await import(`../../src/components/mercbot/${name}.vue`)).default;

// Every v-dialog in the app opens from its model (none has an activator for Vuetify to give focus back to), so each
// gives focus back with useReturnFocus, watching the same state its model reads: read from the components' sources.
const COMPONENTS = new URL("../../src/components/", import.meta.url);

/** The arguments of each call to `name` in `script`, parentheses balanced. */
function callsOf(script, name) {
  const found = [];
  for (let at = script.indexOf(`${name}(`); at >= 0; at = script.indexOf(`${name}(`, at + 1)) {
    let depth = 0;
    const start = at + name.length + 1;
    for (let index = start - 1; index < script.length; index += 1) {
      depth += script[index] === "(" ? 1 : script[index] === ")" ? -1 : 0;
      if (!depth) {
        found.push(script.slice(start, index));
        break;
      }
    }
  }
  return found;
}

describe("every dialog in the app", () => {
  it("gives focus back to what opened it, watching the state its model reads", async () => {
    const files = readdirSync(COMPONENTS, { recursive: true }).filter((file) => String(file).endsWith(".vue"));
    const missing = [];
    const withDialogs = [];
    for (const file of files) {
      const { descriptor } = parse(readFileSync(new URL(String(file), COMPONENTS), "utf8"));
      const models = [...(descriptor.template?.content ?? "").matchAll(/<v-dialog\b[^>]*?(?:v-model|:model-value)="([^"]+)"/gu)].map(([, model]) => model);
      const calls = callsOf(descriptor.scriptSetup?.content ?? "", "useReturnFocus");
      if (models.length) withDialogs.push(String(file));
      for (const model of models) {
        const names = (model.match(/[A-Za-z_$][\w$]*/gu) ?? []).filter((name) => name !== "Boolean");
        const at = calls.findIndex((call) => names.every((name) => new RegExp(`\\b${name.replace("$", "\\$")}\\b`, "u").test(call)));
        if (at < 0) missing.push(`${file}: ${model}`);
        else calls.splice(at, 1);
      }
    }
    // A dialog in the shared frame (MercbotDialogFrame.vue, one of these) has the frame give focus back. A new v-dialog
    // joins this list.
    expect([withDialogs.sort(), missing]).toEqual([[
      "apps/AppDialog.vue",
      "mercbot/MercbotAppsModal.vue",
      "mercbot/MercbotChangeTemplateDialog.vue",
      "mercbot/MercbotDialogFrame.vue",
      "mercbot/MercbotInviteDialog.vue",
      "mercbot/MercbotKnowledgeSection.vue",
      "mercbot/MercbotNewBotDialog.vue",
      "mercbot/MercbotNewChat.vue",
      "mercbot/MercbotNewHomeDialog.vue",
      "mercbot/MercbotSettingsDialog.vue",
      "mercbot/MercbotSettingsTemplates.vue",
      "mercbot/MercbotShortcutsDialog.vue",
      "mercbot/MercbotVaultImport.vue"
    ], []]);
  });
});

describe("the shell's dialogs", () => {
  it("each give focus back to what opened them, watching whether they're open", async () => {
    vi.stubGlobal("fetch", pending);
    const given = {};
    for (const [name, props] of Object.entries(DIALOGS)) {
      const dialog = LOADED[name];
      used.length = 0;
      bareMount(dialog, props).unmount();
      given[name] = used.map((open) => toValue(open));
    }
    expect(given).toEqual(Object.fromEntries(Object.keys(DIALOGS).map((name) => [name, [true]])));
  });
});
