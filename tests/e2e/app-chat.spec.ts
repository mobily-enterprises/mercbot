import { HOME, expect, openShell, test, type Page } from "./harness";

// The app's chat with its bot (D-147) stays as the person left it when the window changes size, on the Test Preview
// target: its fixture home's published Contacts app, whose bot is the home's main bot, Mercbot, made as the shell first
// opens. A window widened from a phone's width to a computer's never opens the chat, and one narrowed never closes it:
// only Ask, and the chat's own close, do. The test changes no records; asking makes the person's chat with Mercbot.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/app-chat.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const PHONE = { width: 390, height: 900 };
const COMPUTER = { width: 1280, height: 900 };

/** The window at `size`, once the frame has drawn it: its bar says whether it is a phone's, and two frames pass. */
async function resize(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  const bar = page.locator(".app-frame__bar");
  if (size.width < 600) await expect(bar).toHaveClass(/\bapp-frame__bar--phone\b/u);
  else await expect(bar).not.toHaveClass(/\bapp-frame__bar--phone\b/u);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test("a resize never opens or closes the app's chat: it stays as the person left it", async ({ page }) => {
  await openShell(page);
  await page.setViewportSize(PHONE);
  await page.goto(`${HOME}/apps/contacts`);
  await expect(page.locator("thead th").first()).toBeVisible();
  const ask = page.locator(".app-ask-bot");
  const chat = page.getByRole("region", { name: "Chat with Mercbot" });
  await expect(ask).toBeVisible();
  await expect(chat).toHaveCount(0);

  await resize(page, COMPUTER);
  await expect(chat, "widened, the chat stays closed").toHaveCount(0);
  await expect(ask).not.toHaveClass(/\bv-btn--active\b/u);

  await ask.click();
  await expect(chat).toBeVisible();
  await resize(page, PHONE);
  await expect(chat, "narrowed, the chat stays open, over the app").toBeVisible();
  await resize(page, COMPUTER);
  await expect(chat, "widened again, still open").toBeVisible();
  await expect(ask).toHaveClass(/\bv-btn--active\b/u);
});
