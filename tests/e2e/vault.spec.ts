import { HOME, MADE_UP, connectTestDb, deleteBot, expect, expectRefusal, homeApi, makeBot, openShell, seedMessage, settingsFromPalette, shell, test, type Page, type Route, keepShot } from "./harness";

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

/** New item's menu, named by New item. */
const newItemMenu = (page: Page) => page.getByRole("menu", { name: "New item" });
/** New item's choice named `item`, a menu item. */
const newItemChoice = (page: Page, item: string) => newItemMenu(page).getByRole("menuitem", { name: item, exact: true });

async function newItem(page: Page, item: string) {
  await page.getByRole("button", { name: "New item" }).click();
  await newItemChoice(page, item).click();
}

/** Settings → Vault's rows, each an item with its Delete (its loading rows are hidden from the page's roles). */
const vaultRows = (page: Page) => page.getByRole("dialog", { name: "Settings" }).getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Delete / }) });

/** Deletes the Vault items whose label contains `text`, as the test leaves the data it found. */
async function deleteItems(page: Page, text: string) {
  const api = await homeApi(page);
  // The Vault answers 50 at a time (D-218): its search finds them, a page at a time, until none is left.
  for (;;) {
    const { items } = await api.get(`/vault?q=${encodeURIComponent(text)}`);
    if (!items.length) return;
    for (const item of items) await api.del(`/vault/${item.id}`);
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
    const dialog = page.getByRole("dialog", { name: "Import from a CSV file" });
    await dialog.locator("input[type=file]").setInputFiles({ name: "Passwords.csv", mimeType: "text/csv", buffer: Buffer.from(file) });

    // A file of logins is read as logins: the chosen kind is pressed, and the others not.
    const kinds = dialog.getByRole("group", { name: "What the rows are" });
    await expect(kinds.getByRole("button", { name: "Logins" })).toHaveAttribute("aria-pressed", "true");
    await expect(kinds.getByRole("button", { name: "Cards" })).toHaveAttribute("aria-pressed", "false");
    await expect(dialog.getByText("2 items will be added; 1 row can't be.")).toBeVisible();
    const preview = dialog.getByRole("table");
    await expect(preview.getByRole("columnheader")).toHaveText(["Row", "Website", "Username or email", "Password", "Notes"]);
    // The first item's row, after the headers' own.
    await expect(preview.getByRole("row").nth(1).getByRole("cell")).toHaveText(["2", `first-${stamp}.example`, "me@example.com", "••••••", ""]);
    await expect(dialog).not.toContainText("Second-secret-2");
    await expect(dialog.getByText("Row 4: A login needs a website and a password.", { exact: true })).toBeVisible();
    await keepShot(page, info.outputPath("vault-import.png"));
    // A column can be left out: the preview drops it.
    const notes = dialog.getByRole("combobox", { name: "Notes" });
    await expect(notes).toHaveValue("note");
    // Its list opened from the keyboard, as a person on the field opens it.
    await notes.press("Enter");
    await page.getByRole("option", { name: "Not used" }).click();
    await expect(preview.getByRole("columnheader")).toHaveText(["Row", "Website", "Username or email", "Password"]);

    const imported = page.waitForResponse((response) => response.url().endsWith(`${VAULT}/import`));
    await dialog.getByRole("button", { name: "Import 2 items" }).click();
    expect((await imported).status()).toBe(200);
    await expect(dialog).toBeHidden();
    await page.getByRole("textbox", { name: "Search the vault" }).fill(stamp);
    await expect(vaultRows(page)).toHaveCount(2);
    await expect(vaultRows(page).nth(0).getByText(`second-${stamp}.example`, { exact: true })).toBeVisible();
    await expect(vaultRows(page).nth(1).getByText(`first-${stamp}.example`, { exact: true })).toBeVisible();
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
    const dialog = page.getByRole("dialog", { name: "Import from a CSV file" });
    await dialog.locator("input[type=file]").setInputFiles({ name: "contacts.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
    await dialog.getByRole("button", { name: "Import 150 items" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Added 100 items before the import stopped. Mercbot is busy. Select Import to add the others.");
    await expect(dialog.getByText("50 items will be added.", { exact: true })).toBeVisible();
    // The dialog scrolls rather than squeeze its preview or its message, which would hide their ends.
    const squeezed = () => dialog.locator(".mb-import__preview, [role=alert]").evaluateAll((parts) => parts.filter((part) => part.scrollHeight > part.clientHeight + 1).length);
    // The preview's first five items, after its headers' row.
    await expect(dialog.getByRole("table").getByRole("row")).toHaveCount(6);
    await expect.poll(squeezed).toBe(0);

    await dialog.getByRole("button", { name: "Import 50 items" }).click();
    await expect(dialog).toBeHidden();
    expect(calls).toBe(3);
    // The search is sent once typing pauses: its answer, not the list shown before it, is what's counted.
    const searched = page.waitForResponse((response) => new URL(response.url()).pathname === VAULT && new URL(response.url()).searchParams.get("q") === stamp);
    await page.getByRole("textbox", { name: "Search the vault" }).fill(stamp);
    await searched;
    // All 150 are there, 50 a page (D-218).
    await expect(vaultRows(page)).toHaveCount(50);
    await expect(vaultRows(page).first()).toContainText(stamp);
    await page.getByRole("button", { name: "Show more" }).click();
    await expect(vaultRows(page)).toHaveCount(100);
    await page.getByRole("button", { name: "Show more" }).click();
    await expect(vaultRows(page)).toHaveCount(150);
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
      const fields = { fullName: `Ada Lovelace ${stamp}`, email: "ada@example.com" };
      return route.fulfill({ status: 200, contentType: "application/json", headers: { [MADE_UP]: "1" }, body: JSON.stringify({ fields }) });
    });
    await openVault(page);
    await newItem(page, "Contact info");
    const form = page.getByRole("dialog", { name: "New contact info" });
    await expect(form.getByText("A photo of a business card, a letter or another document. The pictures AI reads it; Mercbot doesn't keep the photo.", { exact: true })).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await form.getByRole("button", { name: "Upload a photo" }).click();
    await (await chooser).setFiles({ name: "card.png", mimeType: "image/png", buffer: PICTURE });
    await expect(form.getByText("Filled in from the photo. Check each detail before saving.", { exact: true })).toBeVisible();
    // Every field a read fills, City and Country among them, is the form's own: tests/client/vaultPhotoFills.vitest.js.
    await expect(form.getByLabel("Full name")).toHaveValue(`Ada Lovelace ${stamp}`);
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
    await expect(vaultRows(page).getByText(`Ada Lovelace ${stamp}`, { exact: true })).toBeVisible();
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
  const form = page.getByRole("dialog", { name: "New contact info" });
  const view = form.getByLabel("Camera view");

  // A double press starts one camera, and Cancel turns it off.
  await form.getByRole("button", { name: "Scan with camera" }).dblclick();
  await expect.poll(() => view.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
  await expect.poll(states).toEqual(["live"]);
  // The camera's own Cancel (the form has one of its own).
  await form.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Cancel" }).click();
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
  const form = page.getByRole("dialog", { name: "New card" });
  await expect(form.getByRole("button", { name: "Scan with camera" })).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Upload a photo" })).toHaveCount(0);
  await expect(form.getByText("Type the card's details: cards aren't read from photos, so a card's number never goes to an AI.", { exact: true })).toBeVisible();
});

/** The Vault's row for the item labelled `label`, in Settings → Vault. */
const vaultRow = (page: Page, label: string) => vaultRows(page).filter({ has: page.getByText(label, { exact: true }) });

// Show (D-263): the server opens the sealed password; Copy puts it on the clipboard; a minute on, the values hide by
// themselves (vaultReveal.js SHOWN_FOR, on the page's clock, held here and moved on past it), and a keyboard's focus on
// a Copy that goes with them moves to the item's Show, never to the page.
test("Show reveals a saved password from the keyboard, Copy puts it on the clipboard, and a minute later it hides with the focus on Show", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const stamp = `e2e${Date.now()}`;
  const site = `show-${stamp}.example`;
  try {
    await (await homeApi(page)).post("/vault", { kind: "login", data: { website: site, username: "pat", password: "Shown-secret-1" } });
    await page.clock.install();
    await openVault(page);
    const row = vaultRow(page, site);
    const show = row.getByRole("button", { name: `Show ${site}` });
    const revealed = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/reveal"));
    await show.focus();
    await page.keyboard.press("Enter");
    expect((await revealed).status()).toBe(200);
    // What's shown, as a list of names and values: each value beside its Copy.
    await expect(row.getByRole("term")).toHaveText(["Password"]);
    await expect(row.getByRole("definition").filter({ hasNot: page.getByRole("button") })).toHaveText(["Shown-secret-1"]);
    const hide = row.getByRole("button", { name: `Hide ${site}` });
    await expect(hide).toBeFocused();
    // Hide, then Change and Delete, then the shown password's Copy.
    for (const name of [`Change ${site}`, `Delete ${site}`, "Copy password"]) {
      await page.keyboard.press("Tab");
      await expect(row.getByRole("button", { name })).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(row.getByRole("button", { name: "Copy password" })).toHaveText("Copied");
    await expect(row.getByRole("status")).toHaveText("Password copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Shown-secret-1");

    await page.clock.runFor(60_000);
    await expect(row.getByRole("term")).toHaveCount(0);
    await expect(page.getByText("Shown-secret-1")).toHaveCount(0);
    await expect(show).toBeFocused();
  } finally {
    await deleteItems(page, stamp);
  }
});

// The list's loading rows are a real row's size where the rows arrive (the first page held on its way), so nothing
// moves when they do.
test("Settings → Vault's loading rows are where its rows arrive, each a row's height", async ({ page }) => {
  const stamp = `e2e${Date.now()}`;
  let release = () => {};
  try {
    const api = await homeApi(page);
    for (const n of [1, 2, 3]) await api.post("/vault", { kind: "login", data: { website: `row${n}-${stamp}.example`, username: "pat", password: `Row-secret-${n}` } });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route((url) => url.pathname === VAULT, async (route: Route) => {
      if (route.request().method() === "GET") await held;
      return route.fallback();
    });
    await openShell(page);
    await settingsFromPalette(page, "Vault");
    const boxes = (rows: Element[]) => rows.slice(0, 3).map((row) => {
      const box = row.getBoundingClientRect();
      return { top: Math.round(box.top), height: Math.round(box.height) };
    });
    const loading = page.getByRole("list", { name: "Loading the vault" });
    await expect(loading).toBeVisible();
    // Measured once Settings has finished opening (while it scales in, every box is a little smaller): two reads alike.
    let last = "";
    await expect.poll(async () => {
      const now = JSON.stringify(await loading.locator(":scope > li").evaluateAll(boxes));
      const settled = now === last;
      last = now;
      return settled;
    }).toBe(true);
    const shapes = await loading.locator(":scope > li").evaluateAll(boxes);
    expect(shapes).toHaveLength(3);
    release();
    await expect(loading).toHaveCount(0);
    const rows = vaultRows(page);
    await expect(rows.nth(2)).toBeVisible();
    expect(await rows.evaluateAll(boxes), "each row where its loading row was, as tall").toEqual(shapes);
  } finally {
    release();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await deleteItems(page, stamp);
  }
});

test.describe("with the connection gone", () => {
  // The page's calls fail with no answer here on purpose, which the API guard would count.
  test.use({ apiGuard: false });

  test("a Vault read that can't reach Mercbot says so in place with Try again, and no error dialog", async ({ page, context }) => {
    const stamp = `e2e${Date.now()}`;
    const site = `offline-${stamp}.example`;
    try {
      await (await homeApi(page)).post("/vault", { kind: "login", data: { website: site, username: "pat", password: "Offline-secret-1" } });
      await openVault(page);
      await expect(vaultRow(page, site)).toBeVisible();
      await context.setOffline(true);
      const logins = page.getByRole("tab", { name: /^Logins/u });
      await logins.click();
      const problem = page.getByRole("alert").filter({ hasText: "The vault didn't load." });
      await expect(problem).toBeVisible();
      await expect(logins).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("dialog").filter({ hasText: "Attention required" })).toHaveCount(0);

      await context.setOffline(false);
      const read = page.waitForResponse((response) => new URL(response.url()).pathname === VAULT && new URL(response.url()).searchParams.get("kind") === "login");
      await problem.getByRole("button", { name: "Try again" }).click();
      expect((await read).status()).toBe(200);
      await expect(problem).toHaveCount(0);
      await expect(vaultRow(page, site)).toBeVisible();
    } finally {
      await context.setOffline(false);
      await deleteItems(page, stamp);
    }
  });
});

// New item → Login, filled and saved without the pointer; the focus comes back to New item as the dialog closes.
test("a login is added from the keyboard alone, and the focus comes back to New item", async ({ page }) => {
  const stamp = `e2e${Date.now()}`;
  const site = `keys-${stamp}.example`;
  try {
    await openVault(page);
    const newItemButton = page.getByRole("button", { name: "New item" });
    await newItemButton.focus();
    await page.keyboard.press("ArrowDown");
    const login = newItemChoice(page, "Login");
    await expect(login).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "New login" });
    await expect(dialog).toBeVisible();
    // A new login's dialog opens with the focus in its first field.
    await expect(dialog.getByRole("textbox", { name: "Website" })).toBeFocused();
    await page.keyboard.type(site);
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("textbox", { name: "Username or email (optional)" })).toBeFocused();
    await page.keyboard.type("pat");
    await page.keyboard.press("Tab");
    await expect(dialog.getByLabel("Password", { exact: true })).toBeFocused();
    await page.keyboard.type("Typed-secret-1");
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === VAULT && response.request().method() === "POST");
    await page.keyboard.press("Enter");
    expect((await saved).status()).toBe(200);
    await expect(dialog).toBeHidden();
    await expect(vaultRow(page, site)).toContainText("pat");
    await expect(newItemButton).toBeFocused();
  } finally {
    await deleteItems(page, stamp);
  }
});

/**
 * A bot of the test's own with a Vault card in its direct chat asking for a login to `site` (vault_item, D-263), as a
 * bot's vault_card add leaves it. The test deletes the bot (deleteBot), which takes the chat and the card with it.
 */
async function askingCard(page: Page, knex: ReturnType<typeof connectTestDb>, stamp: string, site: string) {
  const bot = await makeBot(page, `Keeper ${stamp}`);
  const { workspace_id: homeId } = await knex("conversations").where({ id: bot.chatId }).first("workspace_id");
  const messageId = await seedMessage(knex, { homeId, chatId: bot.chatId, kind: "vault_item", botId: bot.id, body: { kind: "login", label: "Shop login", site, status: "asking" } });
  return { bot, messageId };
}

// A bot's card asking for a login: Add opens the form on its website; a double press of Save adds it once, through the
// chat; the card then shows the item, with no Add.
test("a Vault card asking for a login is added once from its Add, however fast Save is pressed twice, and then shows the item", async ({ page }) => {
  const stamp = `e2e${Date.now()}`;
  const site = `card-${stamp}.example`;
  const knex = connectTestDb();
  let botId = "";
  try {
    const { bot, messageId } = await askingCard(page, knex, stamp, site);
    botId = bot.id;
    const adds: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith(`/vault-cards/${messageId}`)) adds.push(request.url());
    });
    await openShell(page, `?chat=${bot.chatId}`);
    const asking = shell.chat(page).getByRole("region", { name: "Vault: Shop login" });
    await expect(asking.getByText(`Login to add to the vault · ${site}`, { exact: true })).toBeVisible();
    await asking.getByRole("button", { name: "Add", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New login" });
    await expect(dialog.getByRole("textbox", { name: "Website" })).toHaveValue(site);
    await dialog.getByRole("textbox", { name: "Username or email (optional)" }).fill("pat");
    await dialog.getByLabel("Password", { exact: true }).fill("Card-secret-1");
    await dialog.getByRole("button", { name: "Save login" }).dblclick();
    await expect(dialog).toBeHidden();

    const shown = shell.chat(page).getByRole("region", { name: `Vault: ${site}` });
    await expect(shown.getByText(`${site} · pat`, { exact: true })).toBeVisible();
    await expect(shown.getByRole("button", { name: "Show", exact: true })).toBeVisible();
    await expect(shown.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
    expect(adds).toHaveLength(1);
    const card = await knex("messages").where({ id: messageId }).first("body");
    expect([card.body.status, card.body.label]).toEqual(["added", site]);
    const { items } = await (await homeApi(page)).get(`/vault?q=${stamp}`);
    expect(items.map((item: { label: string }) => item.label)).toEqual([site]);
  } finally {
    if (botId) await deleteBot(page, botId);
    await deleteItems(page, stamp);
    await knex.destroy();
  }
});

// Two tabs: the card's Add dialog is open here while another tab adds the item. The dialog stays an Add (it never turns
// into a Change of the other's item), its Save is refused in the server's words, and what was typed stays.
test("a Vault card's Add dialog stays an Add while another tab adds the item, and its Save is refused keeping what was typed", async ({ page }) => {
  const stamp = `e2e${Date.now()}`;
  const site = `twotabs-${stamp}.example`;
  const knex = connectTestDb();
  let botId = "";
  try {
    const { bot, messageId } = await askingCard(page, knex, stamp, site);
    botId = bot.id;
    const api = await homeApi(page);
    await openShell(page, `?chat=${bot.chatId}`);
    // The chat's one Vault card, by what its name starts with: the rest changes to the item's once the other tab has added it.
    const card = shell.chat(page).getByRole("region", { name: /^Vault: / });
    await card.getByRole("button", { name: "Add", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New login" });
    const username = dialog.getByRole("textbox", { name: "Username or email (optional)" });
    const password = dialog.getByLabel("Password", { exact: true });
    await username.fill("pat");
    await password.fill("Card-secret-1");

    // The other tab adds it: the chat's news reaches this page, whose card now names the item.
    await api.post(`/chats/${bot.chatId}/vault-cards/${messageId}`, { data: { website: site, username: "sam", password: "Other-tab-1" } });
    await expect(card).toHaveAttribute("aria-label", `Vault: ${site}`);
    await expect(dialog).toBeVisible();

    const path = `/api${HOME}/chats/${bot.chatId}/vault-cards/${messageId}`;
    expectRefusal(`409 POST ${path}`);
    const refused = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === path);
    await dialog.getByRole("button", { name: "Save login" }).click();
    expect((await refused).status()).toBe(409);
    await expect(dialog.getByRole("alert")).toHaveText("That card has already been dealt with.");
    await expect(dialog).toBeVisible();
    await expect(username).toHaveValue("pat");
    await expect(password).toHaveValue("Card-secret-1");

    // The other tab's item is as it added it.
    const { items } = await api.get(`/vault?q=${stamp}`);
    expect(items.map((item: { label: string, data: { username: string } }) => [item.label, item.data.username])).toEqual([[site, "sam"]]);
    expect((await api.post(`/vault/${items[0].id}/reveal`)).values.password).toBe("Other-tab-1");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  } finally {
    if (botId) await deleteBot(page, botId);
    await deleteItems(page, stamp);
    await knex.destroy();
  }
});
