import { defineAsyncComponent } from "vue";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import MenuLinkItem from "/src/components/menus/MenuLinkItem.vue";
import SurfaceAwareMenuLinkItem from "/src/components/menus/SurfaceAwareMenuLinkItem.vue";
import TabLinkItem from "/src/components/menus/TabLinkItem.vue";

// Every page starts this provider, so it imports only what every page shows: the shell's menu links. The account
// settings sections show only on the account pages, so each loads with the page that shows it, never on every page's
// first load (they brought Vuetify's select, grid and the bots' rules into every page's entry).
const AccountSettingsProfileSection = defineAsyncComponent(() => import("/src/components/account/settings/AccountSettingsProfileSection.vue"));
const AccountSettingsPreferencesSection = defineAsyncComponent(() => import("/src/components/account/settings/AccountSettingsPreferencesSection.vue"));
const AccountSettingsBotsSection = defineAsyncComponent(() => import("/src/components/account/settings/AccountSettingsBotsSection.vue"));
const AccountSettingsUsageSection = defineAsyncComponent(() => import("/src/components/account/settings/AccountSettingsUsageSection.vue"));

const MainClientProvider = defineProvider({
  id: "local.main.client",
  requires: {
    components: "client.components"
  },
  setup({ components }) {
    components.register("local.main.ui.menu-link-item", MenuLinkItem);
    components.register("local.main.ui.surface-aware-menu-link-item", SurfaceAwareMenuLinkItem);
    components.register("local.main.ui.tab-link-item", TabLinkItem);
    components.register("local.main.account-settings.section.profile", AccountSettingsProfileSection);
    components.register("local.main.account-settings.section.preferences", AccountSettingsPreferencesSection);
    components.register("local.main.account-settings.section.bots", AccountSettingsBotsSection);
    components.register("local.main.account-settings.section.usage", AccountSettingsUsageSection);
  }
});

export { MainClientProvider };
