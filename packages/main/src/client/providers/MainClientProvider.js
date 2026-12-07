import { defineAsyncComponent } from "vue";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import MenuLinkItem from "/src/components/menus/MenuLinkItem.vue";
import SurfaceAwareMenuLinkItem from "/src/components/menus/SurfaceAwareMenuLinkItem.vue";
import TabLinkItem from "/src/components/menus/TabLinkItem.vue";
import { configurePhoneShortcuts } from "/src/components/mercbot/phoneShortcuts.js";
import { configurePhoneWidget } from "/src/components/mercbot/phoneWidget.js";
import { configurePhoneActivities } from "/src/components/mercbot/phoneActivities.js";
import { configurePushClient } from "/src/components/mercbot/appInstall.js";
import { configureSignOutForgets } from "/src/components/mercbot/signOutForgets.js";

// Every page starts this provider, so it imports only what every page shows: the shell's menu links. The account
// settings sections (Profile and Preferences) show only on the account pages, so each loads with the page that shows it,
// never on every page's first load (they brought Vuetify's select and grid into every page's entry).
const AccountSettingsProfileSection = defineAsyncComponent(() => import("/src/components/account/settings/AccountSettingsProfileSection.vue"));
const AccountSettingsPreferencesSection = defineAsyncComponent(() => import("/src/components/account/settings/AccountSettingsPreferencesSection.vue"));

const MainClientProvider = defineProvider({
  id: "local.main.client",
  requires: {
    components: "client.components"
  },
  // Inside a phone app, its shortcuts (a long press on its icon), its home-screen widget and its Live Activities; on the web there is no
  // mobile capability. push-web's client, through which this device registers for notifications (appInstall.js, D-262).
  optional: {
    mobile: "client.mobile",
    push: "client.push"
  },
  setup({ components, mobile, push }) {
    configurePushClient(push);
    // Signing out forgets the person on this device: their drafts, the home used last, an app form's remembered values.
    configureSignOutForgets();
    configurePhoneShortcuts(mobile?.appShortcuts);
    configurePhoneWidget(mobile?.sharedStore);
    configurePhoneActivities(mobile?.liveActivities);
    components.register("local.main.ui.menu-link-item", MenuLinkItem);
    components.register("local.main.ui.surface-aware-menu-link-item", SurfaceAwareMenuLinkItem);
    components.register("local.main.ui.tab-link-item", TabLinkItem);
    components.register("local.main.account-settings.section.profile", AccountSettingsProfileSection);
    components.register("local.main.account-settings.section.preferences", AccountSettingsPreferencesSection);
  }
});

export { MainClientProvider };
