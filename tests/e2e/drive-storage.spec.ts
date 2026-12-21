import { existsSync } from "node:fs";
import path from "node:path";
import { SETTLE_MS } from "../../packages/files/src/server/fileMoves.js";
import { hostingSkip } from "../support/hostingSkip.mjs";
import { FILE_MOVES, passTestPreviewTimeout } from "../support/testPreviewClock.mjs";
import type { Locator } from "@playwright/test";
import { HOME, cleanupAfterEach, connectTestDb, expect, expectRefusal, openShell, settingsFromPalette, skipPause, test, type Page, keepShot } from "./harness";

// A home's files kept in Google Drive (D-80), on the Test Preview target, whose Google is a local stand-in
// (tests/support/fakeDrive.mjs): from Settings → File storage the owner connects a Google Drive account in Connect accounts and
// moves the home's files there; once the account needs signing in again, Settings and the Files page say so, and
// Sign in again brings it back. The mount itself, and a refused renewal signing the account out, are proven in the
// server and toolbox tests (driveStorage.integration.test.js, tests/server/toolbox/driveMount.toolbox.js).
const ACCOUNT = "pat@example.com";
// Every move runs rclone, which the Test Preview takes from the toolbox, else from PATH (remoteMounts.js): without it a
// move stops at once ("couldn't read the files where they are now"). A machine with the bots' toolbox but no rclone fails
// at once, saying it's missing; one with neither skips, saying so loudly (CI installs rclone, so runs it).
const RCLONE = [path.resolve(process.env.MERCBOT_TOOLS_DIR || ".tools", "bin"), ...String(process.env.PATH || "").split(path.delimiter)]
  .some((dir) => Boolean(dir) && existsSync(path.join(dir, "rclone")));
const SKIP = hostingSkip(RCLONE ? [] : ["rclone"]);
test.skip(Boolean(SKIP), String(SKIP));
test.describe.configure({ mode: "serial" });
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

async function openFilesSettings(page: Page) {
  await settingsFromPalette(page, "File storage");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByText("Where this home keeps its files")).toBeVisible();
  return settings;
}

/** Connect accounts, on Google Drive's page: the window is named by the page it shows. */
const driveInConnectApps = (page: Page) => page.getByRole("dialog", { name: "Google Drive" });

/** The Add account step: the form named Add account. */
const addAccountStep = (page: Page) => driveInConnectApps(page).getByRole("form", { name: "Add account" });

/** Settings → File storage' alert that the home's Drive needs signing in again. */
const signedOut = (settings: ReturnType<Page["getByRole"]>) => settings.getByRole("alert").filter({ hasText: "needs signing in again" });

/**
 * Settings → File storage following a move until `ended` shows: the page reads the move again every 2 seconds
 * (MercbotSettingsFiles.vue follow), each wait passed on the page's clock (skipPause) instead of waited out.
 */
async function followMove(page: Page, ended: Locator) {
  await skipPause(page, 2000, () => expect(ended).toBeVisible({ timeout: 1_000 }));
}

/** `click` opens the sign-in in its own window, which signs in at the stand-in and closes by itself (D-110). */
async function signInAtStandIn(page: Page, click: () => Promise<void>) {
  const opened = page.context().waitForEvent("page");
  await click();
  const window = await opened;
  await expect.poll(() => window.isClosed()).toBe(true);
}

test("a home's files go to Google Drive, and a Drive that needs signing in again says so until it's signed in", async ({ page }, info) => {
  // A hosting requirement: a machine with the toolbox but without it fails here, naming what it lacks.
  expect(RCLONE, "rclone is installed: in the toolbox (npm run tools:install), or on PATH").toBe(true);
  const knex = connectTestDb();
  const { id: homeId, name: homeName } = await knex("workspaces").where({ slug: "you" }).first("id", "name");
  // The home's Google Drive set aside, so the test starts with no Drive in the home whatever another file left, and put
  // back after it: its accounts and its mark as added.
  const drive = { workspace_id: homeId, plugin_id: "google-drive" };
  const keptAccounts = await knex("plugin_accounts").where(drive);
  const keptMarks = await knex("home_plugins").where(drive);
  // The fixtures' home's files are a few kilobytes: the stand-in's 15 GiB less them is 15.0 GB free (fakeDrive.mjs).
  const folderLine = `In the folder “Mercbot – ${homeName}” of ${ACCOUNT}'s Google Drive. 15.0 GB free of 15.0 GB.`;
  cleanup.after(async () => {
    // Away from the home first, so the page reads nothing of its storage while it's put back.
    if (page.url() !== "about:blank") await page.goto("about:blank").catch(() => null);
    await knex("file_storage").where({ workspace_id: homeId }).del();
    await knex("plugin_accounts").where(drive).del();
    await knex("home_plugins").where(drive).del();
    if (keptAccounts.length) await knex("plugin_accounts").insert(keptAccounts.map((row) => ({ ...row, tokens: row.tokens === null ? null : JSON.stringify(row.tokens) })));
    if (keptMarks.length) await knex("home_plugins").insert(keptMarks);
    await knex.destroy();
  });
  await knex("file_storage").where({ workspace_id: homeId }).del();
  await knex("plugin_accounts").where(drive).del();
  await knex("home_plugins").where(drive).del();

  // No Google Drive yet: Settings → File storage leads to Connect accounts, where the owner signs in. The page's clock, running as
  // usual, is moved past Settings' rereads of a move (followMove).
  await page.clock.install();
  await openShell(page);
  let settings = await openFilesSettings(page);
  await settings.getByText("In Google Drive", { exact: true }).click();
  await expect(settings.getByText("No Google Drive account is connected yet.")).toBeVisible();
  await settings.getByRole("button", { name: "Connect Google Drive" }).click();
  const modal = driveInConnectApps(page);
  await expect(modal.getByRole("heading", { level: 2 })).toContainText("Google Drive");
  // Add to this home opens the Add account step (D-110, D-111).
  await modal.getByRole("button", { name: "Add to this home", exact: true }).click();
  await signInAtStandIn(page, () => addAccountStep(page).getByRole("button", { name: "Sign in with Google" }).click());
  await expect(modal.getByTestId("account-line").filter({ hasText: ACCOUNT })).toContainText("Connected");
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();

  // Chosen and saved: the home's files move to Mercbot's folder in that Drive, the screen following the move as it
  // copies and checks them (tests/server/toolbox/fileMoves.toolbox.js).
  settings = await openFilesSettings(page);
  await settings.getByText("In Google Drive", { exact: true }).click();
  await expect(settings.getByRole("button", { name: "Google Drive account" })).toContainText(ACCOUNT);
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings.getByText(`Moving this home's files from Mercbot to Google Drive (${ACCOUNT})`)).toBeVisible();
  await expect(settings.getByRole("button", { name: "Save" })).toBeDisabled();
  await keepShot(page, info.outputPath("drive-moving.png"));
  await followMove(page, page.getByText(`This home's files are now kept in Google Drive (${ACCOUNT})`));
  // The folder, and the Drive's space, looked at once the move ends, as when the page opens.
  await expect(settings.getByText(folderLine, { exact: true })).toBeVisible();
  await keepShot(page, info.outputPath("drive-chosen.png"));

  // Google refused the next renewal (driveStorage.integration.test.js): the account needs signing in again.
  await knex("plugin_accounts").where({ ...drive, label: ACCOUNT }).update({ status: "needs-auth", tokens: null, connected_at: null });

  // The home's Files page says why, and links to signing in.
  expectRefusal(`409 GET /api${HOME}/files?folder=${encodeURIComponent("/files/shared")}`);
  await page.goto(`${HOME}/files`);
  const signInLink = page.getByRole("link", { name: "Sign in again", exact: true });
  await expect(page.getByText("This home's files are in Google Drive, which needs signing in again.")).toBeVisible();
  await expect(signInLink).toBeVisible();
  await keepShot(page, info.outputPath("files-sign-in-again.png"));

  // Settings → File storage says so too; the choice is kept.
  await openShell(page);
  settings = await openFilesSettings(page);
  const alert = signedOut(settings);
  await expect(alert).toContainText(`Google Drive (${ACCOUNT}) needs signing in again. The files are safe there`);
  await expect(alert.getByRole("button", { name: "Sign in again" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Sign in again from the Files page's link: Connect accounts opens on Google Drive.
  await page.goto(`${HOME}/files`);
  await signInLink.click();
  await expect(modal.getByRole("heading", { level: 2 })).toContainText("Google Drive");
  const row = modal.getByTestId("account-line").filter({ hasText: ACCOUNT });
  await signInAtStandIn(page, () => row.getByRole("button", { name: "Sign in again" }).click());
  await expect(row).toContainText("Connected");
  await page.keyboard.press("Escape");
  settings = await openFilesSettings(page);
  await expect(settings.getByText(folderLine, { exact: true })).toBeVisible();
  await expect(signedOut(settings)).toHaveCount(0);

  // Back on Mercbot: the files move back from the Drive, as the later specs on this Test Preview expect them.
  await settings.getByText("On Mercbot", { exact: true }).click();
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings.getByText(`Moving this home's files from Google Drive (${ACCOUNT}) to Mercbot`)).toBeVisible();
  // Moving them from the Drive first waits SETTLE_MS (15 s) for saves on their way through other servers' mounts
  // (fileMoves.js): the Test Preview's clock passes it (testPreviewClock.mjs).
  await passTestPreviewTimeout(knex, FILE_MOVES, SETTLE_MS);
  await followMove(page, page.getByText("This home's files are now kept on Mercbot"));
});
