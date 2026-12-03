import { describe, expect, it } from "vitest";
import { staticImports } from "./staticImports.js";

// What a home's page (the shell: src/pages/w/[workspaceSlug].vue and its index) brings as it loads, before it shows
// the chats (Speed pass, M1-3, M2-2, M2-4). The shell's dialogs and viewers a person may never open in a visit
// (Settings, BotApp Center's Apps window, Add bots, the search palette, a chat's computer, a file or a view open on its
// own), a page's Versions, and apps' screen runtime (appRuntime.js, with its formulas) load with their first opening
// instead; Settings' sections each with its own showing, but General, which Settings opens on; BotApp Center's tabs each
// with its own opening, but My BotApps, which it opens on (A-4).
const HOME_PAGE = ["src/pages/w/[workspaceSlug].vue", "src/pages/w/[workspaceSlug]/index.vue"];
const ON_FIRST_OPENING = [
  "src/components/apps/MercbotViewViewer.vue",
  "src/components/apps/appRuntime.js",
  "src/components/mercbot/MercbotAppsModal.vue",
  "src/components/mercbot/MercbotFileViewer.vue",
  "src/components/mercbot/MercbotLiveView.vue",
  "src/components/mercbot/MercbotNewBotDialog.vue",
  "src/components/mercbot/MercbotPageVersions.vue",
  "src/components/mercbot/MercbotSearchPalette.vue",
  "src/components/mercbot/MercbotSettingsDialog.vue"
];
const SETTINGS_SECTIONS = [
  "src/components/mercbot/MercbotSettingsAbout.vue",
  "src/components/mercbot/MercbotSettingsCommonKnowledge.vue",
  "src/components/mercbot/MercbotSettingsComputer.vue",
  "src/components/mercbot/MercbotSettingsFiles.vue",
  "src/components/mercbot/MercbotSettingsLink.vue",
  "src/components/mercbot/MercbotSettingsMainBot.vue",
  "src/components/mercbot/MercbotSettingsPermissions.vue",
  "src/components/mercbot/MercbotSettingsRecurringTasks.vue",
  "src/components/mercbot/MercbotSettingsTemplates.vue",
  "src/components/mercbot/MercbotSettingsUsage.vue",
  "src/components/mercbot/MercbotSettingsVault.vue"
];

describe("a home's page as it loads", () => {
  it("brings none of the shell's dialogs and viewers, a page's Versions or apps' screen runtime, which load as they first open", () => {
    expect(staticImports(HOME_PAGE).filter((file) => ON_FIRST_OPENING.includes(file))).toEqual([]);
  });

  it("brings neither the details beside a chat nor the closed Invite, Shortcuts, About and connect-explainer dialogs, which load as they first show", () => {
    const shownLater = [
      "src/components/files/FileBrowser.vue",
      "src/components/mercbot/MercbotAboutDialog.vue",
      "src/components/mercbot/MercbotChangeTemplateDialog.vue",
      "src/components/mercbot/MercbotChatDetails.vue",
      "src/components/mercbot/MercbotConnectExplainer.vue",
      "src/components/mercbot/MercbotDetailsPanel.vue",
      "src/components/mercbot/MercbotInviteDialog.vue",
      "src/components/mercbot/MercbotMemberCard.vue",
      "src/components/mercbot/MercbotShortcutsDialog.vue",
      "src/components/templates/TemplateBrowser.vue"
    ];
    expect(staticImports(HOME_PAGE).filter((file) => shownLater.includes(file))).toEqual([]);
  });

  it("brings Settings with only its General section (with its notifications); each other section loads as it shows", () => {
    const settings = staticImports(["src/components/mercbot/MercbotSettingsDialog.vue"]);
    expect(settings.filter((file) => /MercbotSettings[A-Z]\w*\.vue$/u.test(file))).toEqual([
      "src/components/mercbot/MercbotSettingsDialog.vue",
      "src/components/mercbot/MercbotSettingsGeneral.vue",
      "src/components/mercbot/MercbotSettingsNotifications.vue",
      "src/components/mercbot/MercbotSettingsSelect.vue"
    ]);
    expect(settings.filter((file) => SETTINGS_SECTIONS.includes(file))).toEqual([]);
  });

  it("brings BotApp Center with its My BotApps tab; Get BotApps, Activity, Scripts and Look each load as they open", () => {
    const tabs = ["AppsActivity.vue", "AppsLook.vue", "AppsScripts.vue", "AppsTemplates.vue"].map((file) => `src/components/apps/${file}`);
    expect(staticImports(["src/components/apps/AppsHome.vue"]).filter((file) => tabs.includes(file))).toEqual([]);
  });
});
