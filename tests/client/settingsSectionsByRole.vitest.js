import { effectScope, nextTick, reactive, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// Settings' sections by role (normal-mode cleanup): File storage, Website and Main bot and Builder are listed to the
// home's owners and admins alone, as a member can change nothing there and has nothing of their own in them. Computer
// (resetting the computers of chats only they are in), Permissions (their own approval rules) and Mercbot account (who
// runs the copy links it; who linked it unlinks it) stay a member's too. A member's Settings, search palette and address follow the same list: an address
// naming one of those sections opens All settings for a member, as one naming a section Settings hasn't got does.
// Vuetify's dialog is a stand-in drawing its content in place; the route and router stand-ins record each call.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
vi.mock("vue-router", () => ({ RouterLink: {}, useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
const { default: MercbotSettingsDialog } = await import("../../src/components/mercbot/MercbotSettingsDialog.vue");
const { useShellDialogs } = await import("../../src/components/mercbot/useShellDialogs.js");
const { paletteCommands } = await import("../../src/components/mercbot/paletteEntries.js");

const MEMBER_SECTIONS = [
  "General", "Computer", "Permissions", "Templates", "Bots' common knowledge", "Recurring tasks", "Vault", "Spending",
  "Mercbot account", "About"
];
const OWNER_SECTIONS = [
  "General", "Computer", "Permissions", "File storage", "Website", "Templates", "Main bot and Builder",
  "Bots' common knowledge", "Recurring tasks", "Vault", "Spending", "Mercbot account", "About"
];

/** The rows of All settings' list, on a computer, for a person who manages the home or not. */
async function listedTo(manages) {
  const { html } = await rendered(MercbotSettingsDialog, { modelValue: true, section: "", manages }, () => {}, { clientWidth: 1280, clientHeight: 800 });
  const nav = html.match(/<nav[^>]*aria-label="Settings sections"[^>]*>([\s\S]*?)<\/nav>/u);
  return [...nav[1].matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, words]) => textOf(words));
}

/** The shell's dialogs at `query`, for a person whose managing the home is `manages` (null while not yet read). */
function shellAt(query, manages) {
  const route = reactive({ query });
  const router = { push: vi.fn((to) => (route.query = to.query)), replace: vi.fn((to) => (route.query = to.query)) };
  const scope = effectScope();
  const dialogs = scope.run(() => useShellDialogs({ route, router, manages }));
  return { dialogs, route, stop: () => scope.stop() };
}

describe("Settings' sections by role", () => {
  it("lists a member the sections they use", async () => {
    expect(await listedTo(false)).toEqual(MEMBER_SECTIONS);
  });

  it("lists an owner or admin every section", async () => {
    expect(await listedTo(true)).toEqual(OWNER_SECTIONS);
  });

  it("offers a member's search palette only the sections listed to them", () => {
    const shell = shellAt({}, ref(false));
    const offered = paletteCommands({ settingsSections: shell.dialogs.settingsSections.value, theme: "system" })
      .filter((command) => command.category === "Settings")
      .map((command) => command.title);
    expect(offered).toEqual(MEMBER_SECTIONS.map((title) => `Settings: ${title}`));
    shell.stop();
  });

  it("opens All settings for a member whose address names a section for owners and admins", async () => {
    const shell = shellAt({ chat: "4", settings: "main-bot" }, ref(false));
    await nextTick();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value, shell.route.query]).toEqual([true, "", { chat: "4", settings: null }]);
    shell.stop();
  });

  it("opens Permissions for a member asking for their own rules, as a draft's Manage rules does", async () => {
    const shell = shellAt({}, ref(false));
    shell.dialogs.openSettings("permissions");
    await nextTick();
    expect([shell.dialogs.settingsOpen.value, shell.dialogs.settingsSection.value]).toEqual([true, "permissions"]);
    shell.stop();
  });

  it("opens All settings for a member once their homes are read after the address was", async () => {
    const manages = ref(null);
    const shell = shellAt({ settings: "files" }, manages);
    await nextTick();
    const before = shell.dialogs.settingsSection.value;
    manages.value = false;
    await nextTick();
    expect([before, shell.dialogs.settingsSection.value, shell.route.query]).toEqual(["files", "", { settings: null }]);
    shell.stop();
  });

  it("opens the section for an owner whose address names it", async () => {
    const shell = shellAt({ settings: "computer" }, ref(true));
    await nextTick();
    expect([shell.dialogs.settingsSection.value, shell.route.query]).toEqual(["computer", { settings: "computer" }]);
    shell.stop();
  });
});
