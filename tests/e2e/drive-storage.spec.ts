import { existsSync } from "node:fs";
import path from "node:path";
import { SETTLE_MS } from "../../packages/files/src/server/fileMoves.js";
import { FILE_MOVES, passTestPreviewTimeout } from "../support/testPreviewClock.mjs";
import { connectTestDb, expect, expectRefusal, openShell, test, type Page, keepShot } from "./harness";

// A home's files kept in Google Drive (D-80), on the Test Preview target, whose Google is a local stand-in
// (tests/support/fakeDrive.mjs): from Settings → Files the owner connects a Google Drive account in Connect apps and
// moves the home's files there; once the account needs signing in again, Settings and the Files page say so, and
// Sign in again brings it back. The mount itself, and a refused renewal signing the account out, are proven in the
// server and toolbox tests (driveStorage.integration.test.js, tests/server/toolbox/driveMount.toolbox.js).
const HOME = "/w/you";
const ACCOUNT = "pat@example.com";
// Every move runs rclone, which the Test Preview takes from the toolbox, else from PATH (remoteMounts.js): without it a
// move stops at once ("couldn't read the files where they are now"), so this test waits for a host with it, as
// the toolbox's fileMoves.toolbox.js and driveMount.toolbox.js do.
const RCLONE = [path.resolve(process.env.MERCBOT_TOOLS_DIR || ".tools", "bin"), ...String(process.env.PATH || "").split(path.delimiter)]
  .some((dir) => Boolean(dir) && existsSync(path.join(dir, "rclone")));
test.describe.configure({ mode: "serial" });
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

async function openFilesSettings(page: Page) {
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Settings: Files");
  await page.keyboard.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByText("Where this home keeps its files")).toBeVisible();
  return settings;
}

/** `click` opens the sign-in in its own window, which signs in at the stand-in and closes by itself (D-110). */
async function signInAtStandIn(page: Page, click: () => Promise<void>) {
  const opened = page.context().waitForEvent("page");
  await click();
  const window = await opened;
  await expect.poll(() => window.isClosed()).toBe(true);
}

test("a home's files go to Google Drive, and a Drive that needs signing in again says so until it's signed in", async ({ page }, info) => {
  test.skip(!RCLONE, "rclone isn't installed: not in the toolbox (npm run tools:install), nor on PATH");
  const knex = connectTestDb();
  const home = knex("workspaces").select("id").where({ slug: "you" });
  const { csrfToken } = await (await page.request.get("/api/session")).json();
  const { plugins } = await (await page.request.get(`/api${HOME}/plugins`)).json();
  const wasInstalled = Boolean(plugins.find((plugin: { id: string, installed?: boolean }) => plugin.id === "google-drive")?.installed);
  try {
    await knex("file_storage").whereIn("workspace_id", home).del();
    await knex("plugin_accounts").where({ plugin_id: "google-drive", label: ACCOUNT }).del();

    // No Google Drive yet: Settings → Files leads to Connect apps, where the owner signs in.
    await openShell(page);
    let settings = await openFilesSettings(page);
    await settings.getByText("In Google Drive", { exact: true }).click();
    await expect(settings.getByText("No Google Drive account is connected yet.")).toBeVisible();
    await settings.getByRole("button", { name: "Connect Google Drive" }).click();
    const modal = page.locator(".mb-apps-modal");
    await expect(modal.locator(".mb-detail__head").getByRole("heading", { level: 2 })).toContainText("Google Drive");
    // Add to this home, or + Add account once the app is added, opens the Add account step (D-110, D-111).
    await (wasInstalled
      ? modal.getByRole("button", { name: "+ Add account" })
      : modal.locator(".mb-detail__head").getByRole("button", { name: "Add to this home", exact: true })).click();
    await signInAtStandIn(page, () => modal.locator(".mb-add-account").getByRole("button", { name: "Sign in with Google" }).click());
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
    await expect(page.getByText(`This home's files are now kept in Google Drive (${ACCOUNT})`)).toBeVisible({ timeout: 60000 });
    await expect(settings.getByText(`In the folder “Mercbot – `)).toContainText(`of ${ACCOUNT}'s Google Drive.`);
    // The Drive's space, looked at once the move ends, as when the page opens: the stand-in's 15 GiB (fakeDrive.mjs).
    await expect(settings.getByText(`In the folder “Mercbot – `)).toContainText(/ \d+\.\d GB free of 15\.0 GB\./u);
    await keepShot(page, info.outputPath("drive-chosen.png"));

    // Google refused the next renewal (driveStorage.integration.test.js): the account needs signing in again.
    await knex("plugin_accounts").where({ plugin_id: "google-drive", label: ACCOUNT }).update({ status: "needs-auth", tokens: null, connected_at: null });

    // The home's Files page says why, and links to signing in.
    expectRefusal(`409 GET /api${HOME}/files?folder=${encodeURIComponent("/files/shared")}`);
    await page.goto(`${HOME}/files`);
    const signInLink = page.locator(".mb-files__sign-in");
    await expect(page.getByText("This home's files are in Google Drive, which needs signing in again.")).toBeVisible();
    await expect(signInLink).toHaveText("Sign in again");
    await keepShot(page, info.outputPath("files-sign-in-again.png"));

    // Settings → Files says so too; the choice is kept.
    await openShell(page);
    settings = await openFilesSettings(page);
    const alert = settings.locator(".mb-files-set__signed-out");
    await expect(alert).toContainText(`Google Drive (${ACCOUNT}) needs signing in again. The files are safe there`);
    await expect(alert.getByRole("button", { name: "Sign in again" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Sign in again from the Files page's link: Connect apps opens on Google Drive.
    await page.goto(`${HOME}/files`);
    await signInLink.click();
    await expect(modal.locator(".mb-detail__head").getByRole("heading", { level: 2 })).toContainText("Google Drive");
    const row = modal.getByTestId("account-line").filter({ hasText: ACCOUNT });
    await signInAtStandIn(page, () => row.getByRole("button", { name: "Sign in again" }).click());
    await expect(row).toContainText("Connected");
    await page.keyboard.press("Escape");
    settings = await openFilesSettings(page);
    await expect(settings.getByText(`In the folder “Mercbot – `)).toBeVisible();
    await expect(settings.locator(".mb-files-set__signed-out")).toHaveCount(0);

    // Back on Mercbot: the files move back from the Drive, as the later specs on this Test Preview expect them.
    await settings.getByText("On Mercbot", { exact: true }).click();
    await settings.getByRole("button", { name: "Save" }).click();
    await expect(settings.getByText(`Moving this home's files from Google Drive (${ACCOUNT}) to Mercbot`)).toBeVisible();
    // Moving them from the Drive first waits SETTLE_MS (15 s) for saves on their way through other servers' mounts
    // (fileMoves.js): the Test Preview's clock passes it (testPreviewClock.mjs).
    await passTestPreviewTimeout(knex, FILE_MOVES, SETTLE_MS);
    await expect(page.getByText("This home's files are now kept on Mercbot")).toBeVisible({ timeout: 60000 });
  } finally {
    await knex("file_storage").whereIn("workspace_id", home).del();
    await knex("plugin_accounts").where({ plugin_id: "google-drive", label: ACCOUNT }).del();
    await knex.destroy();
    if (!wasInstalled) await page.request.delete(`/api${HOME}/plugins/google-drive`, { headers: { "csrf-token": csrfToken } });
  }
});
