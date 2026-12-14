import { createPlacementRegistry } from "@jskit-ai/shell-web/client/placement";
import PLACEMENT_EXTENSIONS from "./placementExtensions.js";
import { runsInNativeApp } from "./components/mercbot/nativeApp.js";

const registry = createPlacementRegistry();
const { addPlacement } = registry;

export { addPlacement };

export default function getPlacements() {
  return registry.build();
}

addPlacement({
  id: "account-app.home.menu.home",
  target: "shell.primary-nav",
  kind: "link",
  surfaces: ["home"],
  order: 50,
  props: {
    label: "Home",
    surface: "home",
    scopedSuffix: "/",
    unscopedSuffix: "/",
    exact: true
  }
});

// Inside a phone app older than the server serves (APP_MIN_VERSION_IOS, APP_MIN_VERSION_ANDROID), JSKIT's "please
// update" screen, which opens the app's store page. Web requests are never refused, so a web page never loads it.
addPlacement({
  id: "mobile.update-required",
  target: "shell.status",
  kind: "component",
  surfaces: ["*"],
  order: 0,
  when: () => runsInNativeApp(),
  componentToken: "mobile.web.update-required"
});

addPlacement({
  id: "auth.profile.widget",
  target: "shell.status",
  kind: "component",
  surfaces: ["*"],
  order: 1000,
  componentToken: "auth.web.profile.widget"
});

addPlacement({
  id: "users.profile.menu.settings",
  target: "auth.profile-menu",
  kind: "link",
  surfaces: ["*"],
  order: 500,
  when: (context) => context?.auth?.authenticated === true,
  props: {
    label: "Your account",
    to: "/account"
  }
});

addPlacement({
  id: "users.account.settings.profile",
  target: "settings.sections",
  owner: "account-settings",
  kind: "component",
  surfaces: ["account"],
  order: 100,
  componentToken: "local.main.account-settings.section.profile",
  props: {
    value: "profile",
    title: "Profile",
    usesSharedRuntime: true
  }
});

// Your homes, after Profile: every home the person is in, with their role, Open and Make a new home
// (MercbotAccountHomes.vue).
addPlacement({
  id: "account.homes",
  target: "settings.sections",
  owner: "account-settings",
  kind: "component",
  surfaces: ["account"],
  order: 150,
  componentToken: "local.main.account-settings.section.homes",
  props: {
    value: "homes",
    title: "Your homes",
    icon: "$home",
    summary: "Every home you're in"
  }
});

addPlacement({
  id: "users.account.settings.preferences",
  target: "settings.sections",
  owner: "account-settings",
  kind: "component",
  surfaces: ["account"],
  order: 200,
  componentToken: "local.main.account-settings.section.preferences",
  props: {
    value: "preferences",
    title: "Preferences",
    usesSharedRuntime: true
  }
});

// Notifications are the person's own, not the home's (D-133): this device, which news notifies them, quiet hours and
// their devices, the same in every home (MercbotSettingsNotifications.vue), so they're here, not in the home's Settings.
// Mercbot sends no product, activity or security emails yet, so there are no email switches. No Bots or Spending section
// either: the bots' rules are Settings → Permissions' and the month's spending Settings → Spending's (UX pass, SR-Q1).
addPlacement({
  id: "account.notifications",
  target: "settings.sections",
  owner: "account-settings",
  kind: "component",
  surfaces: ["account"],
  order: 250,
  componentToken: "local.main.account-settings.section.notifications",
  props: {
    value: "notifications",
    title: "Notifications",
    icon: "$notifications",
    summary: "On this device, and what notifies you"
  }
});

// What a copy built on Mercbot adds (src/placementExtensions.js). A person's own copy (D-81) has no signing in or out.
for (const placement of PLACEMENT_EXTENSIONS) addPlacement(placement);
