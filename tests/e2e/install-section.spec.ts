import type { Browser, BrowserContextOptions, PlaywrightWorkerArgs } from "@playwright/test";
import { HOME, expect, openShell, shell, skipPause, test, type Page, keepShot } from "./harness";

// The invitation to install Mercbot (D-157): on a phone, a big section at the top of the home page for everyone, signed
// in or not, every visit, until Mercbot runs as the installed app; its one button installs as the browser can there:
// the browser's own sheet, Share → Add to Home Screen on an iPhone, or how from the browser's menu.

const ANDROID: BrowserContextOptions = {
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true
};
const IPHONE: BrowserContextOptions = {
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true
};

const invitation = (page: Page) => page.getByRole("region", { name: "Put Mercbot on your phone" });
const installButton = (page: Page) => invitation(page).getByRole("button", { name: "Install Mercbot" });

/** The browser's offer to install (beforeinstallprompt), as Chrome and Edge give it: its sheet, once shown, sets `window.prompted`. */
async function offerInstall(page: Page) {
  await page.evaluate(() => {
    const offer = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt: async () => {
        (window as unknown as { prompted: boolean }).prompted = true;
      },
      userChoice: Promise.resolve({ outcome: "accepted" })
    });
    window.dispatchEvent(offer);
  });
}

/** What a page in the installed app's window is told: Android's display mode, or an iPhone's navigator.standalone. */
function runsInstalledScript() {
  const ask = window.matchMedia.bind(window);
  window.matchMedia = (query: string) => (query === "(display-mode: standalone)"
    ? ({ matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as MediaQueryList)
    : ask(query));
  Object.defineProperty(Navigator.prototype, "standalone", { get: () => true, configurable: true });
}

type Fixtures = { browser: Browser; playwright: PlaywrightWorkerArgs["playwright"]; baseURL?: string; storageState?: unknown };

/**
 * A phone's browser signed out, at Mercbot's main address: the page and its files reach it, as a copy built on Mercbot
 * that has people sign in serves them to anyone, but every call to the API goes without the copy's key (D-81), so the
 * server refuses it as it refuses anyone not signed in. Nothing it answers is kept as a cookie.
 */
async function signedOutPhone({ browser, playwright, baseURL, storageState }: Fixtures, device: BrowserContextOptions, installed = false) {
  const keyed = await playwright.request.newContext({ baseURL, storageState: storageState as string });
  // Without the test's own signed-in state, which a context the test makes takes by default.
  const context = await browser.newContext({ ...device, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  const origin = new URL(String(baseURL)).origin;
  await context.route((url) => url.origin === origin && !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/socket.io"), async (route) => {
    const answer = await keyed.fetch(route.request());
    // The body comes decoded and whole, so its encoding and length go with the cookie.
    const { "set-cookie": _cookie, "content-encoding": _encoding, "content-length": _length, ...headers } = answer.headers();
    await route.fulfill({ status: answer.status(), headers, body: await answer.body() });
  });
  const close = async () => {
    await context.close();
    await keyed.dispose();
  };
  try {
    if (installed) await context.addInitScript(runsInstalledScript);
    const page = await context.newPage();
    const refused = page.waitForResponse((response) => new URL(response.url()).pathname.startsWith("/api/") && response.status() === 401);
    await page.goto("/");
    await refused;
    return { page, close };
  } catch (error) {
    await close();
    throw error;
  }
}

test.describe("on an Android phone", () => {
  test.use(ANDROID);

  test("signed out, the home page opens with the invitation to install at its top, across it, with its button", async ({ browser, playwright, baseURL, storageState }, testInfo) => {
    const phone = await signedOutPhone({ browser, playwright, baseURL, storageState }, ANDROID);
    try {
      await expect(installButton(phone.page)).toBeVisible();
      expect(await invitation(phone.page).boundingBox()).toMatchObject({ x: 0, y: 0, width: 412 });
      await keepShot(phone.page, testInfo.outputPath("install-phone-signed-out.png"), { animations: "disabled" });
    } finally {
      await phone.close();
    }
  });

  test("signed in, the shell opens below it, and the old one-time banner never comes beside it", async ({ page }) => {
    await page.clock.install();
    await openShell(page);
    await offerInstall(page);
    const top = await invitation(page).boundingBox();
    expect(top).toMatchObject({ x: 0, y: 0, width: 412 });
    expect((await shell.chat(page).boundingBox())?.y).toBe(top!.height);
    // The banner came 8 s in (MercbotAppDevice.vue until D-157): the page's clock passes that, then the person opens a
    // menu, by when it would be showing.
    await skipPause(page, 8000, async () => {
      await page.getByRole("button", { name: "Your chats" }).first().click();
      await expect(page.getByText("Open it from your home screen, full screen, with notifications.")).toHaveCount(0);
    });
    await expect(installButton(page)).toBeVisible();
  });

  // Until the home's people and bots answer, the shell can't tell which chat opens first, and the chat panel waits in
  // its shape (MercbotShell.vue): the invitation is already the short bar that chat opens under, the same one after it
  // opens, so nothing on the page jumps. The home's bots are held back until the bar has been read.
  test("while the shell waits to open the first chat, the invitation is already the short bar the chat opens under", async ({ page }) => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route((url) => url.pathname === `/api${HOME}/bots`, async (route) => {
      await held;
      await route.continue();
    });
    await openShell(page);
    await offerInstall(page);
    await expect(installButton(page)).toHaveText("Install");
    await expect(shell.chat(page).getByLabel("Loading your chats")).toBeVisible();
    await invitation(page).evaluate((bar) => {
      (window as unknown as { invitationBar: Element }).invitationBar = bar;
    });
    answer();
    await expect(shell.chat(page).getByRole("textbox", { name: /^Message / })).toBeVisible();
    expect(await invitation(page).evaluate((bar) => bar === (window as unknown as { invitationBar: Element }).invitationBar), "the same bar").toBe(true);
  });

  test("Install Mercbot opens the browser's own sheet where it offers one, and once installed the invitation goes", async ({ page }) => {
    await openShell(page);
    await offerInstall(page);
    await installButton(page).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted)).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(invitation(page)).toHaveCount(0);
    expect((await shell.chat(page).boundingBox())?.y).toBe(0);
  });

  test("where the browser offers nothing (a private tab, Firefox), Install Mercbot says how: a normal tab, then the browser's menu", async ({ page }) => {
    await openShell(page);
    await installButton(page).click();
    const guide = page.getByRole("dialog").filter({ hasText: "Install Mercbot from your browser's menu" });
    await expect(guide).toContainText("Open Mercbot in a normal tab: a private or incognito tab can't install apps.");
    await expect(guide).toContainText("Open the browser's menu");
    await expect(guide).toContainText("Choose Install app, or Add to Home screen and then Install. Not Create shortcut: a shortcut opens in the browser first.");
    await guide.getByRole("button", { name: "Done" }).click();
    await expect(guide).toBeHidden();
    await expect(installButton(page)).toBeVisible();
  });

  test("running as the installed app, neither the home page nor the shell has it", async ({ browser, playwright, baseURL, storageState, page }) => {
    const phone = await signedOutPhone({ browser, playwright, baseURL, storageState }, ANDROID, true);
    try {
      // Mercbot's main address, signed out: its plain page, the one main landmark (index.vue), and no shell.
      await expect(phone.page.getByRole("main")).toBeVisible();
      await expect(shell.sidebar(phone.page)).toHaveCount(0);
      await expect(invitation(phone.page)).toHaveCount(0);
    } finally {
      await phone.close();
    }
    await page.addInitScript(runsInstalledScript);
    await openShell(page);
    await expect(shell.chat(page)).toBeVisible();
    await expect(invitation(page)).toHaveCount(0);
  });
});

test.describe("on an iPhone", () => {
  test.use(IPHONE);

  test("Install Mercbot shows Share → Add to Home Screen", async ({ page }) => {
    await openShell(page);
    await installButton(page).click();
    const guide = page.getByRole("dialog").filter({ hasText: "Add Mercbot to your Home Screen" });
    await expect(guide).toContainText("Tap Share");
    await expect(guide).toContainText("Choose Add to Home Screen");
    await guide.getByRole("button", { name: "Done" }).click();
    await expect(guide).toBeHidden();
  });

  test("opened from the Home Screen, the shell has none", async ({ page }) => {
    await page.addInitScript(runsInstalledScript);
    await openShell(page);
    await expect(shell.chat(page)).toBeVisible();
    await expect(invitation(page)).toHaveCount(0);
  });
});

test("on a computer, the shell has none", async ({ page }) => {
  await openShell(page);
  await expect(shell.chat(page)).toBeVisible();
  await expect(invitation(page)).toHaveCount(0);
});
