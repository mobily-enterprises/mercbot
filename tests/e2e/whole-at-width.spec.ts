import { expect, keepShot, makeChat, openShell, test, type Page } from "./harness";

// What the User experience pass's AFTER walks found cut or covered at their widths, as a browser draws it (D-242): the
// sidebar's Connect apps keeps its whole name at the default width; Settings → Vault's New item stays clear of Close on
// a 390 px phone; and over an open chat the invitation to install is one short bar, the chat keeping the screen.

type Box = { x: number; y: number; width: number; height: number };
const inside = (inner: Box, outer: Box) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 &&
  inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const apart = (one: Box, other: Box) => one.x + one.width <= other.x || other.x + other.width <= one.x ||
  one.y + one.height <= other.y || other.y + other.height <= one.y;

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

test.describe("at a computer's width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the sidebar's Connect apps shows its whole name inside its button", async ({ page }, testInfo) => {
    await openShell(page);
    const button = page.locator(".mb-sidebar__bottom").getByRole("button", { name: "Connect apps" });
    const label = button.locator(".mb-apps__label");
    await expect(label).toHaveText("Connect apps");
    expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(inside((await label.boundingBox())!, (await button.boundingBox())!)).toBe(true);
    const icons = button.locator(".mb-apps__icons");
    if (await icons.isVisible()) expect(apart((await icons.boundingBox())!, (await label.boundingBox())!)).toBe(true);
    await keepShot(button, testInfo.outputPath("connect-apps-1280.png"));
  });
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("Settings → Vault's New item stays clear of Close", async ({ page }, testInfo) => {
    await openShell(page, "?settings=vault");
    const newItem = page.getByRole("button", { name: "New item" });
    const close = page.getByRole("button", { name: "Close settings" });
    await expect(newItem).toBeVisible();
    expect(apart((await newItem.boundingBox())!, (await close.boundingBox())!)).toBe(true);
    await expect(page.getByRole("link", { name: "Help with Vault" })).toBeVisible();
    await keepShot(page, testInfo.outputPath("vault-390.png"), { animations: "disabled" });
  });

  test("over an open chat the invitation to install is one short bar above it", async ({ page }, testInfo) => {
    await openShell(page);
    const chat = await makeChat(page, { title: "Errands" });
    await openShell(page, `?chat=${chat.id}`);
    const invitation = page.getByRole("region", { name: "Put Mercbot on your phone" });
    await expect(invitation.getByRole("button", { name: "Install Mercbot" })).toBeVisible();
    const bar = (await invitation.boundingBox())!;
    expect([bar.y, bar.height <= 56]).toEqual([0, true]);
    expect((await page.locator("main.mb-chat").boundingBox())!.y).toBeGreaterThanOrEqual(bar.height - 0.5);
    await keepShot(page, testInfo.outputPath("install-bar-chat-390.png"), { animations: "disabled" });
  });
});
