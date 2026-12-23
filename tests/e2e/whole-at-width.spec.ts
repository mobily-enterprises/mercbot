import { expect, keepShot, makeChat, openShell, shell, test, type Page } from "./harness";

// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

// What the User experience pass's AFTER walks found cut or covered at their widths, as a browser draws it (D-242): the
// sidebar's Connect accounts keeps its whole name at the default width; Settings → Vault's New item stays clear of Close on
// a 390 px phone; and over an open chat the invitation to install is one short bar, the chat keeping the screen.

type Box = { x: number; y: number; width: number; height: number };
const inside = (inner: Box, outer: Box) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 &&
  inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const apart = (one: Box, other: Box) => one.x + one.width <= other.x || other.x + other.width <= one.x ||
  one.y + one.height <= other.y || other.y + other.height <= one.y;

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

test.describe("at a computer's width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the sidebar's Connect accounts shows its whole name inside its button, its icons only where they fit beside it", async ({ page }, testInfo) => {
    await openShell(page);
    const button = shell.sidebar(page).getByRole("button", { name: "Connect accounts", exact: true });
    const label = button.getByText("Connect accounts", { exact: true });
    // The app icons are drawn only (no name of their own): MercbotSidebar.vue's `.mb-apps__icons`.
    const icons = button.locator(".mb-apps__icons");
    const whole = async () => {
      await expect(label).toBeVisible();
      expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth), "its name isn't cut").toBe(true);
      expect(inside((await label.boundingBox())!, (await button.boundingBox())!), "its name is inside it").toBe(true);
    };

    // At the sidebar's default width (280 px, shellPreferences.js) the pill, the footer's one entry beside the account
    // (normal-mode cleanup), has room for its icons beside the name (MercbotSidebar.vue's container query, 172 px): both
    // show, the icons clear of the name.
    await expect(shell.sidebar(page)).toHaveJSProperty("offsetWidth", 280);
    await whole();
    await expect(icons).toBeVisible();
    expect(apart((await icons.boundingBox())!, (await label.boundingBox())!), "the icons clear of the name").toBe(true);
    await keepShot(button, testInfo.outputPath("connect-apps-1280.png"));

    // The sidebar narrowed to its narrowest (240 px, shellGeometry.js) by its edge, as a person drags it: the pill has
    // under 172 px inside it, so the icons leave and the name shows whole, alone.
    const edge = (await shell.sidebar(page).getByRole("separator", { name: "Resize sidebar" }).boundingBox())!;
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(239, edge.y + edge.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(shell.sidebar(page)).toHaveJSProperty("offsetWidth", 240);
    await whole();
    await expect(icons).toBeHidden();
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
    expect((await shell.chat(page).boundingBox())!.y).toBeGreaterThanOrEqual(bar.height - 0.5);
    await keepShot(page, testInfo.outputPath("install-bar-chat-390.png"), { animations: "disabled" });
  });
});
