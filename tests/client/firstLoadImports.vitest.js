import { describe, expect, it } from "vitest";
import { staticImports } from "./staticImports.js";

// What every page loads before it shows anything: src/main.js, and what JSKIT's bootstrap starts on every page (the
// client provider of packages/main, src/placement.js, src/placementTopology.js and src/error.js), with every module of
// Mercbot's own they import as they load (static imports and re-exports; an import() loads later, with what shows it). A screen's own
// module there would be in every page's first load; it loads with its screen instead.
const STARTS = ["src/main.js", "packages/main/src/client/index.js", "src/placement.js", "src/placementTopology.js", "src/error.js"];

describe("every page's first load", () => {
  it("brings only the 36 modules of Mercbot's own that every page needs, none a single screen's", () => {
    expect(staticImports(STARTS)).toEqual([
      "config/extensions.js",
      "config/public.js",
      "config/roles.js",
      "config/surfaceAccessPolicies.js",
      "packages/main/src/client/index.js",
      "packages/main/src/client/providers/MainClientProvider.js",
      "src/App.vue",
      "src/components/apps/appExit.js",
      "src/components/apps/appScroll.js",
      "src/components/menus/MenuLinkItem.vue",
      "src/components/menus/SurfaceAwareMenuLinkItem.vue",
      "src/components/menus/TabLinkItem.vue",
      "src/components/mercbot/MercbotDialogFrame.vue",
      "src/components/mercbot/MercbotPill.vue",
      "src/components/mercbot/MercbotUiButton.vue",
      "src/components/mercbot/appInstall.js",
      // A page's own uncaught errors go to the server from the start (D-312); what sends them loads only then.
      "src/components/mercbot/browserFailures.js",
      // Where amazing mode's cards go, which the shared dialog frame asks as it opens (D-322).
      "src/components/mercbot/chatCardHost.js",
      // No form offers the browser's memory of what was typed elsewhere, on any page (the owner, 22 Nov).
      "src/components/mercbot/fieldAutocomplete.js",
      // A file dropped outside a drop zone never opens in place of Mercbot, on any page (D-114).
      "src/components/mercbot/fileDrop.js",
      "src/components/mercbot/nativeApp.js",
      "src/components/mercbot/phoneActivities.js",
      "src/components/mercbot/phoneShortcuts.js",
      "src/components/mercbot/phoneWidget.js",
      // Signing out also forgets what was shared into Mercbot on this device (signOutForgets.js).
      "src/components/mercbot/sharedIn.js",
      // Signing out forgets the person on this device, from whichever page they sign out (D-284).
      "src/components/mercbot/signOutForgets.js",
      "src/components/mercbot/useReturnFocus.js",
      "src/error.js",
      "src/main.js",
      "src/placement.js",
      "src/placementExtensions.js",
      "src/placementTopology.js",
      "src/shellUi.js",
      "src/theme/icons.js",
      "src/theme/index.js",
      "src/views/NotFound.vue"
    ]);
  });
});
