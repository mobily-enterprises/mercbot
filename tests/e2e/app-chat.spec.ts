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

/**
 * The window at `size`, once the frame has drawn it: its bar says whether it is a phone's (a phone's bar puts App details
 * in its overflow menu, a computer's shows it), and two frames pass.
 */
async function resize(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  const details = page.getByRole("button", { name: "App details", exact: true });
  if (size.width < 600) await expect(details).toHaveCount(0);
  else await expect(details).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test("a resize never opens or closes the app's chat: it stays as the person left it", async ({ page }) => {
  await openShell(page);
  await page.setViewportSize(PHONE);
  await page.goto(`${HOME}/apps/contacts`);
  await expect(page.getByRole("columnheader").first()).toBeVisible();
  // Ask, the bar's button that opens and closes the chat with the app's bot (AppAskBot.vue), and says which it is.
  // Its name adds ": something new" while the bot has news.
  const ask = page.getByRole("button", { name: /^Ask Mercbot(: something new)?$/u });
  const chat = page.getByRole("region", { name: "Chat with Mercbot" });
  await expect(ask).toBeVisible();
  await expect(chat).toHaveCount(0);

  await resize(page, COMPUTER);
  await expect(chat, "widened, the chat stays closed").toHaveCount(0);
  await expect(ask).toHaveAttribute("aria-expanded", "false");

  await ask.click();
  await expect(chat).toBeVisible();
  await resize(page, PHONE);
  await expect(chat, "narrowed, the chat stays open, over the app").toBeVisible();
  await resize(page, COMPUTER);
  await expect(chat, "widened again, still open").toBeVisible();
  await expect(ask).toHaveAttribute("aria-expanded", "true");
});

// Between a phone's width and 1280px (a laptop's app beside the sidebar, a tablet turned), the chat is beside the app as
// on a wider window: no scrim over the app, so a tap on the app's screen or a move to another of its screens leaves the
// chat open. Only Ask and the chat's own close open or close it.
test("on a window under 1280px wide, a tap on the app and a move to another screen leave the chat open", async ({ page }) => {
  await openShell(page);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto(`${HOME}/apps/contacts`);
  await expect(page.getByRole("columnheader").first()).toBeVisible();
  const ask = page.getByRole("button", { name: /^Ask Mercbot(: something new)?$/u });
  const chat = page.getByRole("region", { name: "Chat with Mercbot" });
  await ask.click();
  await expect(chat).toBeVisible();

  // A tap on the app's own area, where the person reads it beside the chat.
  const main = await page.locator("main.app-frame__main").boundingBox();
  if (!main) throw new Error("The app's screen area isn't on the page.");
  await page.mouse.click(main.x + 24, main.y + main.height / 2);
  await expect(chat, "a tap on the app leaves the chat open").toBeVisible();

  await page.getByRole("navigation", { name: "App" }).getByRole("link", { name: "Stages" }).click();
  await expect(page).toHaveURL(/\/apps\/contacts\/stages$/u);
  await expect(chat, "a move to another screen leaves the chat open").toBeVisible();
  await expect(ask).toHaveAttribute("aria-expanded", "true");
});
