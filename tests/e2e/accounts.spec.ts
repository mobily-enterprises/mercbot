import type { Locator } from "@playwright/test";
import { HOME, cleanupAfterEach, connectTestDb, expect, openShell, test, type Page, keepShot } from "./harness";
import { newPeople } from "../support/homes.mjs";

// One account workflow for every app (D-110), on the Test Preview target, whose Google is a local stand-in
// (tests/support/fakeDrive.mjs) that signs in as pat@example.com at once. In Connect accounts exactly one control starts a
// sign-in, on the account step: Add to this home and + Add account only open it. The sign-in opens in a window of its
// own, which closes by itself once this tab has the result; on a phone it takes this tab and comes back. Every account is
// the home's (D-111): its line says in words that everyone in the home and their bots use it, and who added it, with no
// switch; its bin, Rename and Sign in again are for the person who added it and the home's owners and admins. The page a
// sign-in ends on has Close (or Try again) and a small Back to Mercbot. Run on Chromium, Firefox and WebKit (`--browser`).
const APP = "google-drive";
const ADDRESS = "pat@example.com";
// The controls that would start a sign-in, by what they say; the breadcrumb "Connect accounts" only goes back.
const STARTS_SIGN_IN = /^(Sign in\b|Authorize$|Connect$|Reconnect$|Try again$)/u;
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

type Db = ReturnType<typeof connectTestDb>;

/** Connect accounts, on Google Drive's page: the window is named by the page it shows. */
async function openDrive(page: Page) {
  await page.keyboard.press("Control+Shift+m");
  const catalogue = page.getByRole("dialog", { name: "Connect accounts" });
  await catalogue.getByRole("textbox", { name: "Search accounts and skills" }).fill("Google Drive");
  await catalogue.getByRole("group", { name: "Search results" }).getByRole("button", { name: "Google Drive", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "Google Drive" });
  await expect(modal.getByRole("heading", { level: 2 })).toContainText("Google Drive");
  return modal;
}

/** The Add account step: the form named Add account. */
const addAccountStep = (modal: Locator) => modal.getByRole("form", { name: "Add account" });

/** Every control in Connect accounts that would start a sign-in, and those of them on the Add account step. */
async function signInControls(modal: Locator) {
  return [await modal.getByRole("button", { name: STARTS_SIGN_IN }).count(), await addAccountStep(modal).getByRole("button", { name: STARTS_SIGN_IN }).count()];
}

/**
 * The home's Google Drive accounts and its mark for the app set aside for the test and put back after it, so the other
 * specs on this Test Preview find them as they left them. `added` puts the app in the home with an account of `who`
 * (the person, or Kim, a member the test makes), needing sign-in, as the test's starting state.
 */
async function asideDrive(knex: Db) {
  const { id: homeId, owner_user_id: person, name: homeName } = await knex("workspaces").where({ slug: HOME.slice("/w/".length) }).first("id", "owner_user_id", "name");
  const mine = { workspace_id: homeId, plugin_id: APP };
  const accounts = await knex("plugin_accounts").where(mine);
  const marks = await knex("home_plugins").where(mine);
  await knex("plugin_accounts").where(mine).del();
  await knex("home_plugins").where(mine).del();
  let kimId = "";
  const kim = async () => {
    if (kimId) return kimId;
    [kimId] = await newPeople({ knex }, ["Kim"]);
    await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: kimId, role_sid: "member", status: "active" });
    return kimId;
  };
  return {
    homeId: String(homeId),
    homeName: String(homeName),
    person: String(person),
    /** The app in the home, with one account needing sign-in, labelled `label`, added by the person or by Kim. */
    async added(label: string, who: "person" | "kim" = "person") {
      const userId = who === "kim" ? await kim() : String(person);
      await knex("home_plugins").insert({ ...mine, user_id: person }).onConflict(["workspace_id", "plugin_id"]).ignore();
      const [row] = await knex("plugin_accounts").insert({ user_id: userId, workspace_id: homeId, plugin_id: APP, name: "", label, status: "needs-auth" }).returning("id");
      return String(row.id);
    },
    restore: async () => {
      await knex("plugin_accounts").where(mine).del();
      await knex("home_plugins").where(mine).del();
      if (accounts.length) await knex("plugin_accounts").insert(accounts);
      if (marks.length) await knex("home_plugins").insert(marks);
      if (kimId) {
        await knex("workspace_memberships").where({ user_id: kimId }).del();
        await knex("users").where({ id: kimId }).del();
      }
    }
  };
}

/** The line of the account labelled `label`. */
const lineOf = (modal: Locator, label: string) => modal.getByTestId("account-line").filter({ hasText: label });

test.describe("on a computer", () => {
  let knex: Db;
  let aside: Awaited<ReturnType<typeof asideDrive>>;
  /** What the account's line says of who may use it. */
  const everyone = (what: string) => `Everyone in ${aside.homeName}, and their bots, can use ${what}.`;
  /** What the Add account step says before a Drive is connected: the whole Drive, not just Mercbot's folder (D-111, 2b810be3). */
  const wholeDrive = () =>
    `Everyone in ${aside.homeName}, and their bots, can find, read and change files anywhere in this Drive, not just Mercbot's folder. Keep a private Drive in a home of your own.`;
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    knex = connectTestDb();
    aside = await asideDrive(knex);
  });
  test.afterEach(async ({ page }) => {
    // Away from Connect accounts first, so the page reads nothing of the accounts while they're put back.
    if (page.url() !== "about:blank") await page.goto("about:blank").catch(() => null);
    await aside.restore();
    await knex.destroy();
  });

  test("Add to this home opens the Add account step, whose one button is the only control that starts a sign-in, saying who will use the account", async ({ page }, info) => {
    await openShell(page);
    const modal = await openDrive(page);

    // Not added: nothing on the page signs in; Add to this home adds it and opens the Add account step, whose one button
    // does. The step says plainly who will use the account, and asks nothing about it.
    await expect.poll(() => signInControls(modal)).toEqual([0, 0]);
    await expect(modal.getByRole("button", { name: "Add to my apps" })).toHaveCount(0);
    await modal.getByRole("button", { name: "Add to this home", exact: true }).click();
    const step = addAccountStep(modal);
    await expect(step).toBeVisible();
    await expect.poll(() => signInControls(modal)).toEqual([1, 1]);
    await expect(modal.getByRole("button", { name: "Remove from this home" })).toBeVisible();
    await expect(step).toContainText("A Google window opens so you can pick the account.");
    await expect(step).toContainText(wholeDrive());
    await expect(step.getByRole("textbox", { name: "Label for the new account (optional)" })).toHaveValue("");
    await expect(step.getByRole("radiogroup")).toHaveCount(0);
    await expect(step.getByRole("radio")).toHaveCount(0);
    await keepShot(page, info.outputPath("add-account-step.png"));
  });

  test("Sign in with Google opens a window of its own, which closes by itself, leaving the account connected, the home's, its line saying who uses it and who added it", async ({ page }, info) => {
    await openShell(page);
    const modal = await openDrive(page);
    await modal.getByRole("button", { name: "Add to this home", exact: true }).click();

    const opened = page.context().waitForEvent("page");
    await addAccountStep(modal).getByRole("button", { name: "Sign in with Google" }).click();
    const signIn = await opened;
    await expect.poll(() => signIn.isClosed()).toBe(true);
    expect(page.context().pages().length, "no other window stays open").toBe(1);
    const line = lineOf(modal, ADDRESS);
    await expect(line).toContainText("Connected");
    await expect(line).toContainText(`${everyone(ADDRESS)} Added by you.`);
    await expect(line.getByRole("radio")).toHaveCount(0);
    await expect(modal.getByRole("status").filter({ hasText: "is connected as" })).toHaveText(`Google Drive is connected as ${ADDRESS}.`);
    const row = await knex("plugin_accounts").where({ user_id: aside.person, plugin_id: APP, label: ADDRESS }).first();
    expect([String(row.workspace_id), row.status]).toEqual([aside.homeId, "connected"]);
    await keepShot(page, info.outputPath("account-line.png"));

    // Added and connected: still nothing signs in until + Add account opens the step again.
    await expect.poll(() => signInControls(modal)).toEqual([0, 0]);
    await modal.getByRole("button", { name: "+ Add account" }).click();
    await expect.poll(() => signInControls(modal)).toEqual([1, 1]);
    await addAccountStep(modal).getByRole("button", { name: "Cancel" }).click();
  });

  test("an account needing sign-in again has its line's Sign in again as the one control, which hides while the Add account step is open", async ({ page }) => {
    await aside.added(ADDRESS);
    await openShell(page);
    const modal = await openDrive(page);
    const line = lineOf(modal, ADDRESS);
    await expect(line).toContainText("Needs sign-in");
    await expect.poll(() => signInControls(modal)).toEqual([1, 0]);
    await expect(line.getByRole("button", { name: "Sign in again" })).toBeVisible();
    await modal.getByRole("button", { name: "+ Add account" }).click();
    await expect.poll(() => signInControls(modal)).toEqual([1, 1]);
    await expect(line.getByRole("button", { name: "Sign in again" })).toHaveCount(0);
    await addAccountStep(modal).getByRole("button", { name: "Cancel" }).click();
  });

  test("a member's account in the home names who added it, and the home's owner may rename it, sign it in again or remove it", async ({ page }) => {
    // Kim, a member, added a Drive of hers in the home.
    await aside.added("kim@example.com", "kim");
    await openShell(page);
    const modal = await openDrive(page);
    const kims = lineOf(modal, "kim@example.com");
    await expect(kims).toContainText(`${everyone("kim@example.com")} Added by Kim.`);
    await expect(kims.getByRole("button", { name: "Remove kim@example.com" })).toBeVisible();
    await expect(kims.getByRole("button", { name: "Rename kim@example.com" })).toBeEnabled();
    await expect(kims.getByRole("button", { name: "Sign in again" })).toBeVisible();
  });

  // Someone who may not change an account sees its words and no bin, Rename or Sign in again:
  // tests/client/appsModalAccountLine.vitest.js (the line), connectAppsReads.integration.test.js (the server's canChange).

  test("Remove from this home asks first, saying what goes, and Keep keeps it", async ({ page }) => {
    await aside.added(ADDRESS);
    await aside.added("kim@example.com", "kim");
    await openShell(page);
    const modal = await openDrive(page);
    const removing = modal.getByRole("group", { name: "Remove from this home" });
    await modal.getByRole("button", { name: "Remove from this home" }).click();
    await expect(removing).toContainText(`Remove Google Drive from ${aside.homeName}, with its 2 accounts? Everyone's bots stop using it.`);
    await removing.getByRole("button", { name: "Keep" }).click();
    await expect(removing).toHaveCount(0);
    await expect(modal.getByTestId("account-line")).toHaveCount(2);
    expect(await knex("plugin_accounts").where({ workspace_id: aside.homeId, plugin_id: APP }).count({ count: "*" }).first()).toEqual({ count: "2" });
  });

  test("a line's bin asks once more in the line, then the account goes, and the app and the other account stay", async ({ page }) => {
    const mine = await aside.added(ADDRESS);
    await aside.added("kim@example.com", "kim");
    await openShell(page);
    const modal = await openDrive(page);
    const line = lineOf(modal, ADDRESS);
    await line.getByRole("button", { name: `Remove ${ADDRESS}` }).click();
    await expect(line).toContainText(`Remove it for everyone in ${aside.homeName}? Their bots stop using it.`);
    await line.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(line).toHaveCount(0);
    expect(await knex("plugin_accounts").where({ id: mine }).first()).toBeUndefined();
    await expect(lineOf(modal, "kim@example.com")).toHaveCount(1);
    await expect(modal.getByRole("button", { name: "Remove from this home" })).toBeVisible();
  });

  test("removing the app from the home takes its last account with it, and adding it again shows the same step, with nothing to choose", async ({ page }) => {
    await aside.added("kim@example.com", "kim");
    await openShell(page);
    const modal = await openDrive(page);
    const removing = modal.getByRole("group", { name: "Remove from this home" });
    await modal.getByRole("button", { name: "Remove from this home" }).click();
    await expect(removing).toContainText(`Remove Google Drive from ${aside.homeName}, with its account? Everyone's bots stop using it.`);
    await removing.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(modal.getByRole("button", { name: "Add to this home", exact: true })).toBeVisible();
    await expect(modal.getByTestId("account-line")).toHaveCount(0);
    expect(await knex("plugin_accounts").where({ workspace_id: aside.homeId, plugin_id: APP })).toEqual([]);
    expect(await knex("home_plugins").where({ workspace_id: aside.homeId, plugin_id: APP })).toEqual([]);

    // Added again after that: the same step, saying who uses it, with nothing to choose.
    await modal.getByRole("button", { name: "Add to this home", exact: true }).click();
    const step = addAccountStep(modal);
    await expect(step).toContainText(wholeDrive());
    await expect(step.getByRole("radio")).toHaveCount(0);
    await step.getByRole("button", { name: "Cancel" }).click();
  });
});

test("on a phone the sign-in takes the tab and comes back to the app, connected", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const knex = connectTestDb();
  const aside = await asideDrive(knex);
  cleanup.after(async () => {
    await aside.restore();
    await knex.destroy();
  });
  await openShell(page);
  const modal = await openDrive(page);
  await modal.getByRole("button", { name: "Add to this home", exact: true }).click();
  const step = addAccountStep(modal);
  await expect(step).toContainText("Google's sign-in opens here, then brings you back.");
  await keepShot(page, info.outputPath("phone-add-account-step.png"));
  let windows = 0;
  page.context().on("page", () => { windows += 1; });
  await step.getByRole("button", { name: "Sign in with Google" }).click();
  // Back on Mercbot, in this tab, with Connect accounts open on the app and the account connected.
  await expect(lineOf(page.getByRole("dialog", { name: "Google Drive" }), ADDRESS)).toContainText("Connected");
  await expect(page).toHaveURL(new RegExp(`${HOME}$`, "u"));
  expect(windows).toBe(0);
  await keepShot(page, info.outputPath("phone-back-connected.png"));
});

// The person closes the sign-in window once it has gone to Google, before Google answers: the account stays the
// home's, waiting, as the server left it when the sign-in started (sign_in_state "started"), and its line's one control
// starts it again (Reconnect). Google's page is cut off here, so the stand-in's sign-in, which answers at once, never
// ends it.
test("a sign-in window closed before it's done leaves the account needing sign-in, with its one control to start again", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const knex = connectTestDb();
  const aside = await asideDrive(knex);
  cleanup.after(async () => {
    await page.context().unrouteAll({ behavior: "ignoreErrors" });
    await aside.restore();
    await knex.destroy();
  });
  await openShell(page);
  const mercbot = new URL(page.url()).origin;
  let reachedGoogle = () => {};
  const atGoogle = new Promise<void>((resolve) => {
    reachedGoogle = resolve;
  });
  await page.context().route((url) => url.origin !== mercbot && url.pathname === "/authorize", (route) => {
    reachedGoogle();
    return route.abort();
  });
  const modal = await openDrive(page);
  await modal.getByRole("button", { name: "Add to this home", exact: true }).click();
  const opened = page.context().waitForEvent("page");
  await addAccountStep(modal).getByRole("button", { name: "Sign in with Google" }).click();
  const signIn = await opened;
  await atGoogle;
  await signIn.close();

  // Back in Connect accounts, read again as the person finds it.
  await page.keyboard.press("Escape");
  await openDrive(page);
  const line = modal.getByTestId("account-line");
  await expect(line).toHaveCount(1);
  await expect(line).toContainText("Needs sign-in");
  await expect.poll(() => signInControls(modal)).toEqual([1, 0]);
  await expect(line.getByRole("button", { name: "Reconnect" })).toBeVisible();
  const row = await knex("plugin_accounts").where({ workspace_id: aside.homeId, plugin_id: APP }).first("status", "sign_in_state");
  expect([row.status, row.sign_in_state]).toEqual(["needs-auth", "started"]);
  expect(page.context().pages().length, "no sign-in window stays open").toBe(1);

  // Connect accounts still waits for this account's sign-in, reading it every 3 seconds: closed, and its last read
  // answered, before the account the test made is taken away, so the page never asks for an account that's gone.
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect.poll(() => page.evaluate(() => (window as unknown as { e2ePending: () => string[] }).e2ePending())).toEqual([]);
});

test("the page a sign-in ends on: Try again from where it began, else Close, which says to close the tab when it can't", async ({ page }, info) => {
  // A sign-in link that ran out ends on the page that says it didn't connect.
  const ended = "/api/connections/callback?state=ran-out&code=late";
  await page.goto(HOME);
  await page.evaluate(() => sessionStorage.setItem("mercbot-sign-in-again", "/account/connect?plugin=google-drive&home=you"));
  await page.goto(ended);
  await expect(page.getByRole("heading", { name: "Couldn't connect" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/account/connect?plugin=google-drive&home=you");
  await expect(page.getByRole("button", { name: "Close" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Back to Mercbot" })).toHaveAttribute("href", "/");
  await keepShot(page, info.outputPath("ended-try-again.png"));

  // Nothing to try again: Close. This tab wasn't opened by a page, so the browser keeps it, and the page says so.
  await page.goto(ended);
  const close = page.getByRole("button", { name: "Close" });
  await expect(close).toBeVisible();
  await expect(page.getByRole("link", { name: "Try again" })).toBeHidden();
  await close.click();
  await expect(page.getByText("You can close this tab now.")).toBeVisible();
  await expect(close).toBeHidden();
  await expect(page.getByRole("link", { name: "Back to Mercbot" })).toBeVisible();
  await keepShot(page, info.outputPath("ended-close-refused.png"));

  // A window a page opened closes with Close.
  const opened = page.context().waitForEvent("page");
  await page.evaluate((address) => { window.open(address, "_blank", "popup,width=520,height=720,noopener"); }, ended);
  const popup = await opened;
  const closed = popup.waitForEvent("close");
  // Its click closes the window at once (signInPage.js), which can be gone before the click reports back.
  await popup.getByRole("button", { name: "Close" }).click().catch((error: Error) => {
    if (!/has been closed/u.test(String(error?.message))) throw error;
  });
  await closed;
  expect(popup.isClosed()).toBe(true);
});
