import { HOME, type Page } from "./harness";

// The bar of open apps at the foot of the page and the panel beside the chats (D-202), as the specs that open apps find
// them (app-bar-keyboard, apps-kept-open, app-update-open, shell-sizes and the specs checking which app the bar shows
// open); what the shell keeps on the device (KEPT, kept) is the fixtures' home's.

/** Where the shell keeps the fixtures' home's open apps on this device (localStorage). */
export const KEPT = `mercbot.openApps.${HOME.split("/").pop()}`;

/** The open apps the shell keeps on this device: `{ apps, active, beside }`. */
export const kept = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "{}"), KEPT);

/** The bar of open apps. */
export const bar = (page: Page) => page.getByRole("navigation", { name: "App switcher" });

/** Contacts kept beside the chats: the panel named by it. */
export const beside = (page: Page) => page.getByRole("complementary", { name: "Contacts, beside the chats" });

/** Drags with the mouse from the middle of `from` to (x, y), in steps, as a person does, without letting go. */
export async function drag(page: Page, from: { x: number, y: number, width: number, height: number }, x: number, y: number) {
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 - 20, { steps: 4 });
  await page.mouse.move(x, y, { steps: 10 });
}
