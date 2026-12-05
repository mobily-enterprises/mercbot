import { HOME, MADE_UP, expect, openShell, settingsFromPalette, test, type Page, type Route, keepShot } from "./harness";

// Settings → Vault's Import from a CSV file and its contact form's Scan with camera and Upload a
// photo (D-17), on the Test Preview target. The photo reader's answer is made up here (the target's stand-in
// model would read any photo as one made-up contact); the import saves for real, and each test deletes what it added.
// Chromium's own stand-in camera (a moving test picture) plays the camera. Run with:
// vibe64-helper playwright --target test-app test tests/e2e/vault.spec.ts
// The home's Vault (D8), at the home's address.
const VAULT = `/api${HOME}/vault`;
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({
  apiGuard: true,
  permissions: ["camera"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] }
});
// The smallest PNG there is: one transparent pixel.
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

async function openVault(page: Page) {
  await openShell(page);
  await settingsFromPalette(page, "Vault");
  await expect(page.getByRole("heading", { name: "Vault", level: 2 })).toBeVisible();
}

async function newItem(page: Page, item: string) {
  await page.getByRole("button", { name: "New item" }).click();
  await page.locator(".v-overlay--active .v-list-item").filter({ hasText: item }).click();
}

/** Deletes the Vault items whose label contains `text`, as the test leaves the data it found. */
async function deleteItems(page: Page, text: string) {
  const { csrfToken } = await (await page.request.get("/api/session")).json();
  // The Vault answers 50 at a time (D-218): its search finds them, a page at a time, until none is left.
  for (;;) {
    const { items } = await (await page.request.get(`${VAULT}?q=${encodeURIComponent(text)}`)).json();
    if (!items.length) return;
    for (const item of items) {
      expect((await page.request.delete(`${VAULT}/${item.id}`, { headers: { "csrf-token": csrfToken } })).ok()).toBe(true);
    }
  }
}

test("a password manager's CSV file is previewed with its secrets hidden, then imported", async ({ page }, info) => {
  const stamp = `e2e${Date.now()}`;
  try {
    const file = [
      "name,url,username,password,note",
      `First,https://www.first-${stamp}.example/login,me@example.com,First-secret-1,`,
      `Second,https://second-${stamp}.example/,you,Second-secret-2,Shared account`,
      `Third,https://third-${stamp}.example/,nobody,,`
    ].join("\n");
    await openVault(page);
    await newItem(page, "Import from a CSV file");
    const dialog = page.locator('.v-overlay--active .mb-import[aria-label="Import from a CSV file"]');
    await dialog.locator("input[type=file]").setInputFiles({ name: "Passwords.csv", mimeType: "text/csv", buffer: Buffer.from(file) });

    await expect(dialog.getByRole("button", { name: "Logins" })).toHaveClass(/v-btn--active/u);
    await expect(dialog.getByText("2 items will be added; 1 row can't be.")).toBeVisible();
    const preview = dialog.locator("table");
    await expect(preview.locator("thead th")).toHaveText(["Row", "Website", "Username or email", "Password", "Notes"]);
    await expect(preview.locator("tbody tr").first().locator("td")).toHaveText(["2", `first-${stamp}.example`, "me@example.com", "••••••", ""]);
    await expect(dialog).not.toContainText("Second-secret-2");
    await expect(dialog.getByText("Row 4: A login needs a website and a password.")).toBeVisible();
    await keepShot(page, info.outputPath("vault-import.png"));
    // A column can be left out: the preview drops it.
    const notes = dialog.getByRole("combobox", { name: "Notes" });
    await expect(notes).toHaveValue("note");
    await dialog.locator(".mb-import__column", { has: page.getByRole("combobox", { name: "Notes" }) }).locator(".v-field").click();
    await page.getByRole("option", { name: "Not used" }).click();
    await expect(preview.locator("thead th")).toHaveText(["Row", "Website", "Username or email", "Password"]);

    const imported = page.waitForResponse((response) => response.url().endsWith(`${VAULT}/import`));
    await dialog.getByRole("button", { name: "Import 2 items" }).click();
    expect((await imported).status()).toBe(200);
    await expect(dialog).toBeHidden();
    await page.getByRole("textbox", { name: "Search the vault" }).fill(stamp);
    await expect(page.locator(".mb-set-row__label")).toHaveText([`second-${stamp}.example`, `first-${stamp}.example`]);
  } finally {
    // What it added goes, whatever failed here.
    await deleteItems(page, stamp);
  }
});

test("an import that stops part way adds only the rest when it's run again", async ({ page }) => {
  const stamp = `e2e${Date.now()}`;
  try {
    const file = ["Name,Email", ...Array.from({ length: 150 }, (_, index) => `Person ${index} ${stamp},p${index}@example.com`)].join("\n");
    // The second batch fails once, as when the server it reached goes away mid-import.
    let calls = 0;
    await page.route(`**${VAULT}/import`, (route: Route) => {
      calls += 1;
      if (calls !== 2) return route.continue();
      return route.fulfill({ status: 503, contentType: "application/json", headers: { [MADE_UP]: "1" }, body: JSON.stringify({ error: "Mercbot is busy.", code: "made_up" }) });
    });
    await openVault(page);
    await newItem(page, "Import from a CSV file");
    const dialog = page.locator('.v-overlay--active .mb-import[aria-label="Import from a CSV file"]');
    await dialog.locator("input[type=file]").setInputFiles({ name: "contacts.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    await dialog.getByRole("button", { name: "Import 150 items" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Added 100 items before the import stopped. Mercbot is busy. Select Import to add the others.");
    await expect(dialog.getByText("50 items will be added.")).toBeVisible();
    // The dialog scrolls rather than squeeze its preview or its message, which would hide their ends.
    const squeezed = () => dialog.locator(".mb-import__preview, [role=alert]").evaluateAll((parts) => parts.filter((part) => part.scrollHeight > part.clientHeight + 1).length);
    await expect(dialog.locator(".mb-import__preview tbody tr")).toHaveCount(5);
    await expect.poll(squeezed).toBe(0);

    await dialog.getByRole("button", { name: "Import 50 items" }).click();
    await expect(dialog).toBeHidden();
    expect(calls).toBe(3);
    // The search is sent once typing pauses: its answer, not the list shown before it, is what's counted.
    const searched = page.waitForResponse((response) => new URL(response.url()).pathname === VAULT && new URL(response.url()).searchParams.get("q") === stamp);
    await page.getByRole("textbox", { name: "Search the vault" }).fill(stamp);
    await searched;
    // All 150 are there, 50 a page (D-218).
    await expect(page.locator(".mb-set-row__label")).toHaveCount(50);
    await expect(page.locator(".mb-set-row__label").first()).toContainText(stamp);
    await page.getByRole("button", { name: "Show more" }).click();
    await expect(page.locator(".mb-set-row__label")).toHaveCount(100);
    await page.getByRole("button", { name: "Show more" }).click();
    await expect(page.locator(".mb-set-row__label")).toHaveCount(150);
    await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
  } finally {
    // What it added goes, whatever failed here.
    await deleteItems(page, stamp);
  }
});

test("contact details read from a photo or the camera fill the form, to be checked before saving", async ({ page }) => {
  const stamp = `e2e${Date.now()}`;
  try {
    const photos: string[] = [];
    await page.route("**/vault/read-photo", async (route: Route) => {
      const request = route.request();
      photos.push(`${request.headers()["content-type"]?.split(";")[0]} ${(request.postDataBuffer() || Buffer.alloc(0)).includes("image/jpeg") ? "jpeg" : "other"}`);
      const fields = { fullName: `Ada Lovelace ${stamp}`, email: "ada@example.com", city: "London", country: "Uruguay" };
      return route.fulfill({ status: 200, contentType: "application/json", headers: { [MADE_UP]: "1" }, body: JSON.stringify({ fields }) });
    });
    await openVault(page);
    await newItem(page, "Contact info");
    const form = page.locator("form.mb-item");
    await expect(form.getByText("The pictures AI reads it; Mercbot doesn't keep the photo.")).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await form.getByRole("button", { name: "Upload a photo" }).click();
    await (await chooser).setFiles({ name: "card.png", mimeType: "image/png", buffer: PICTURE });
    await expect(form.getByText("Filled in from the photo. Check each detail before saving.")).toBeVisible();
    await expect(form.getByLabel("Full name")).toHaveValue(`Ada Lovelace ${stamp}`);
    await expect(form.getByLabel("City")).toHaveValue("London");
    await expect(form.getByRole("combobox", { name: "Country" })).toHaveValue("Uruguay");
    expect(photos).toEqual(["multipart/form-data jpeg"]);

    // The camera: on while its view shows, and off again once the photo is taken.
    await form.getByLabel("Full name").fill("");
    await form.getByRole("button", { name: "Scan with camera" }).click();
    const view = form.getByLabel("Camera view");
    await expect(view).toBeVisible();
    await expect.poll(() => view.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
    await form.getByRole("button", { name: "Take photo" }).click();
    await expect(view).toBeHidden();
    await expect(form.getByLabel("Full name")).toHaveValue(`Ada Lovelace ${stamp}`);
    expect(photos).toEqual(["multipart/form-data jpeg", "multipart/form-data jpeg"]);

    const saved = page.waitForResponse((response) => response.url().endsWith(VAULT) && response.request().method() === "POST");
    await form.getByRole("button", { name: "Save" }).click();
    expect((await saved).status()).toBe(200);
    await expect(form).toBeHidden();
    await expect(page.locator(".mb-set-row__label", { hasText: stamp })).toHaveText(`Ada Lovelace ${stamp}`);
  } finally {
    // What it added goes, whatever failed here.
    await deleteItems(page, stamp);
  }
});

test("the camera is on only while its view shows, however Scan with camera is pressed", async ({ page }) => {
  // Every camera track the page starts (the real streams), to see each turned off again.
  await page.addInitScript(() => {
    const media = navigator.mediaDevices;
    const start = media.getUserMedia.bind(media);
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { cameraTracks: tracks });
    media.getUserMedia = async (constraints) => {
      const stream = await start(constraints);
      tracks.push(...stream.getTracks());
      return stream;
    };
  });
  const states = () => page.evaluate(() => (window as unknown as { cameraTracks: MediaStreamTrack[] }).cameraTracks.map((track) => track.readyState));
  await openVault(page);
  await newItem(page, "Contact info");
  const form = page.locator("form.mb-item");
  const view = form.getByLabel("Camera view");

  // A double press starts one camera, and Cancel turns it off.
  await form.getByRole("button", { name: "Scan with camera" }).dblclick();
  await expect.poll(() => view.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
  await expect.poll(states).toEqual(["live"]);
  await form.locator(".mb-photo").getByRole("button", { name: "Cancel" }).click();
  await expect(view).toBeHidden();
  await expect.poll(states).toEqual(["ended"]);

  // Closing the form while the camera shows turns it off too.
  await form.getByRole("button", { name: "Scan with camera" }).click();
  await expect.poll(states).toEqual(["ended", "live"]);
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect.poll(states).toEqual(["ended", "ended"]);
});

// A card is typed in: the form says so in a line, with no photo buttons that never work (UX pass: two always-disabled
// buttons sent people looking for how to switch them on).
test("a card is never read from a photo, and its form says so instead of offering photo buttons", async ({ page }) => {
  await openVault(page);
  await newItem(page, "Card");
  const form = page.locator("form.mb-item");
  await expect(form.getByRole("button", { name: "Scan with camera" })).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Upload a photo" })).toHaveCount(0);
  await expect(form.locator(".mb-item__note").first()).toHaveText("Type the card's details: cards aren't read from photos, so a card's number never goes to an AI.");
});
