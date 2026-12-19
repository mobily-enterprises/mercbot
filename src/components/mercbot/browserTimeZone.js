import { appsApi } from "@/components/apps/appsApi.js";
import { accountApi } from "./accountApi.js";
import { currentHome } from "./homeApi.js";
import { currentTimeZone, shellPreferences } from "./shellPreferences.js";

/**
 * The person's time zone (their browser's, or the one chosen on this device) where nobody chose one (D-140, amended
 * 2026-12-18), taken as a home's page opens, once on each device:
 * - a home whose apps' zone nobody chose (`timeZoneChosen` false) takes it from an owner's or admin's page, so a new
 *   home's apps take their creator's zone rather than UTC, and so does an older home nobody set; the server leaves a
 *   zone chosen meanwhile (`unlessChosen`);
 * - an account still on JSKIT's default, UTC, takes it too: UTC the account chose itself is changed once on each
 *   device, and stays once chosen again.
 * Neither holds the page up, and one that fails is tried again on the next visit.
 */
export async function takeBrowserTimeZone() {
  const zone = currentTimeZone();
  await Promise.allSettled([homeZone(zone), accountZone(zone)]);
}

async function homeZone(zone) {
  const home = currentHome();
  if (!home || shellPreferences.homeZonesChecked[home]) return;
  const { timeZoneChosen, canManage } = await appsApi.theme();
  if (canManage && timeZoneChosen === false) await appsApi.setTimeZone(zone, { unlessChosen: true });
  // A member's page never sets it; an owner or admin may come later, on their own device.
  if (canManage) shellPreferences.homeZonesChecked = { ...shellPreferences.homeZonesChecked, [home]: true };
}

async function accountZone(zone) {
  if (shellPreferences.accountZoneChecked) return;
  const settings = await accountApi.settings();
  if (settings?.data?.attributes?.preferences?.timeZone === "UTC" && zone !== "UTC") await accountApi.setTimeZone(zone);
  shellPreferences.accountZoneChecked = true;
}
