import { HOME, expect, openShell, shell, test, type Page } from "./harness";

// BotApp Center's Create an app tile from the keyboard (D-158), on the Test Preview target: a person who hasn't read its
// explanation on this device (a fresh browser's storage) sees the tile, a button they reach with Tab; Enter or Space on
// it opens the explanation, and neither does what the page would do with the key (Space would scroll it); any other key
// opens nothing. Client tests can't prove this: they compile the page for the server, which drops a handler's key
// modifiers (.enter, .space, .prevent), so it needs a browser. The tests change no records.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/apps-create-tile-keys.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

type KeysPage = { keysSeen: Array<[string, boolean]> };
/** The explanation the tile opens, with the Builder's name the page uses until it has looked the Builder up. */
const explanation = (page: Page) => page.getByRole("dialog", { name: "Create an app by talking to Mercbot", exact: true });
const EXPLAINED = "There's nothing to set up here. Tell Mercbot in a chat what you'd like, in your own words, and it builds the app for you. Ask it for changes the same way, any time.";

/**
 * BotApp Center entered from the sidebar, its Create an app tile focused, and each key pressed from then on noted as it
 * reaches the window: the key, and whether the page's default for it was prevented on the way.
 */
async function tileFocused(page: Page) {
  await openShell(page);
  await shell.sidebar(page).getByRole("button", { name: "BotApp Center", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${HOME}/apps$`, "u"));
  const tile = page.getByRole("button", { name: "Create an app Describe it to Mercbot and it builds it for you", exact: true });
  await tile.focus();
  await expect(tile).toBeFocused();
  await page.evaluate(() => {
    const seen = (window as unknown as KeysPage).keysSeen = [];
    window.addEventListener("keydown", (event) => seen.push([event.key, event.defaultPrevented]));
  });
  return tile;
}

const keysSeen = (page: Page) => page.evaluate(() => (window as unknown as KeysPage).keysSeen);

test("Enter on the Create an app tile opens its explanation", async ({ page }) => {
  await tileFocused(page);
  await page.keyboard.press("Enter");
  await expect(explanation(page)).toBeVisible();
  await expect(explanation(page)).toContainText(EXPLAINED);
  expect(await keysSeen(page)).toEqual([["Enter", true]]);
});

test("Space on the Create an app tile opens its explanation and doesn't scroll the page", async ({ page }) => {
  await tileFocused(page);
  const scrolled = await page.evaluate(() => window.scrollY);
  await page.keyboard.press(" ");
  await expect(explanation(page)).toBeVisible();
  await expect(explanation(page)).toContainText(EXPLAINED);
  expect(await keysSeen(page)).toEqual([[" ", true]]);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

test("another key on the Create an app tile opens nothing", async ({ page }) => {
  const tile = await tileFocused(page);
  await page.keyboard.press("a");
  // Two frames: whatever the key changed has been drawn by then.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await keysSeen(page)).toEqual([["a", false]]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tile).toBeFocused();
});
