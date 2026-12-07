import type { Knex } from "knex";
import { answered, connectTestDb, expect, homeApi, keepShot, newHome, shell, shotPath, test, type Page } from "./harness";

// The apps tour (D-278), on the Test Preview target, at a phone's width (390) and a computer's (1280), in a new home of
// the test's own, which has Calendar and its bot Planner (D-277). The copy's one person is made due the welcome tour,
// as someone whose welcome is over is (the browser fixtures mark everyone's seen, so no other spec meets it), and put
// back to seen when the test ends. Their welcome chat is made and its script ended, as a person who has finished it.
// - Every control the tour points at is on the page.
// - The whole walk: what an app is, one of many (BotApp Center), opening Calendar for real and the bar it waits in, Ask
//   Planner inside it, the suggested message sent from the chat, which the stand-in model answers by adding the event
//   to Calendar (data_create), shown in Calendar, and closing it, the bar going with it; then it isn't shown again.
// - Skipped midway with Escape it's seen; replayed from Help (the account menu at 1280, the help page's link at 390) it
//   runs without asking or telling the server, and after a reload it doesn't show.
// Screenshots at its checkpoints only when the run collects them (SHOTS_DIR).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/apps-tour.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const SUGGESTION = "Add lunch with Sam to my calendar for tomorrow at 1pm";
const WIDTHS = [{ name: "a computer", width: 1280, height: 800, phone: false }, { name: "a phone", width: 390, height: 844, phone: true }];

/** A home of the test's own, the person due the welcome tour, past their welcome chat; `remove` puts everything back. */
async function tourHome(page: Page, knex: Knex, due: "welcome" | "whats_new" = "welcome") {
  const { slug, path } = await newHome(page, `Orchard ${Date.now().toString(36)}`);
  const home = await knex("workspaces").where({ slug }).first();
  const homeId = String(home.id);
  const owner = String(home.owner_user_id);
  const api = await homeApi(page, path);
  // Its starter apps, Calendar among them, come with its first read of its apps, as a person's do during their welcome.
  await expect(async () => {
    expect((await api.get("/apps")).apps.map((app: { slug: string }) => app.slug)).toContain("calendar");
  }).toPass({ intervals: [250], timeout: 30_000 });
  await api.post("/chats/welcome");
  await knex("conversations").where({ workspace_id: homeId }).update({ onboarding_step: null });
  await knex.raw(
    "insert into person_tours (user_id, apps_due, apps_seen_at) values (?, ?, null) on conflict (user_id) do update set apps_due = excluded.apps_due, apps_seen_at = null",
    [owner, due]
  );
  const remove = async () => {
    if (!page.isClosed() && page.url() !== "about:blank") await page.goto("about:blank").catch(() => null);
    await knex.raw("update person_tours set apps_seen_at = now() where user_id = ?", [owner]);
    await knex("conversations").where({ workspace_id: homeId }).del();
    await knex("bots").where({ workspace_id: homeId }).del();
    for (const table of ["usage_events", "usage_daily", "usage_monthly", "workspace_settings", "workspace_memberships"]) {
      await knex(table).where({ workspace_id: homeId }).del();
    }
    await knex("workspaces").where({ id: homeId }).del();
  };
  return { slug, path, homeId, owner, remove };
}

/** The tour's card titled `title`. */
const card = (page: Page, title: string) => page.getByRole("dialog", { name: title, exact: true });
/** Calendar's frame, on its own screen above the bar or beside the chats. */
const calendar = (page: Page) => page.frameLocator('[data-tour="app-frame-calendar"]:visible');
/** Settings, open over the page: a modal dialog, as any dialog the tour waits under is. */
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings", exact: true });
/** Whether the keyboard's focus is inside an open modal dialog. */
const focusInDialog = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest('[aria-modal="true"]')));
/** Two frames of the page drawn: what the page started has shown. */
const drawn = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/** The page's calls to the tours routes, counted as they're sent. */
function toursCalls(page: Page) {
  const calls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/tours/")) calls.push(`${request.method()} ${path}`);
  });
  return calls;
}

for (const size of WIDTHS) {
  test.describe(`on ${size.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
    });

    test("every control the tour points at is on the page", async ({ page }) => {
      const knex = connectTestDb();
      let home: Awaited<ReturnType<typeof tourHome>> | null = null;
      try {
        home = await tourHome(page, knex);
        await knex.raw("update person_tours set apps_seen_at = now() where user_id = ?", [home.owner]);
        await page.goto(home.path);
        await expect(page.locator(".mb-shell")).toBeVisible();
        if (size.phone) await shell.chat(page).getByRole("button", { name: /^Your chats/u }).click();
        await expect(page.locator('[data-tour="botapp-center"]:visible')).toHaveCount(1);
        const { apps } = await (await homeApi(page, home.path)).get("/apps");
        expect(apps.filter((app: { slug: string }) => app.slug === "calendar").map((app: { name: string }) => app.name)).toEqual(["Calendar"]);
        await page.evaluate((slug) => {
          localStorage.setItem(`mercbot.openApps.${slug}`, JSON.stringify({ apps: [{ slug: "calendar", name: "Calendar", path: "/apps/calendar", usedAt: 1 }], active: "calendar", beside: "" }));
        }, home.slug);
        await page.reload();
        await expect(page.locator('[data-tour="app-bar"]')).toBeVisible();
        await expect(page.locator('[data-tour="app-bar-calendar"]')).toBeVisible();
        await expect(calendar(page).locator('[data-tour="app-ask-bot"]')).toBeVisible();
        await page.locator('[data-testid="switcher-chats"]').click();
        await expect(page.locator('[data-tour="composer"]')).toBeVisible();
      } finally {
        await home?.remove();
        await knex.destroy();
      }
    });

    test("the whole walk: what an app is, BotApp Center, opening Calendar, Ask Planner, the chat's event, and closing it", async ({ page }, testInfo) => {
      const knex = connectTestDb();
      let home: Awaited<ReturnType<typeof tourHome>> | null = null;
      try {
        home = await tourHome(page, knex);
        await page.emulateMedia({ reducedMotion: "reduce" });
        const asked = answered(page, "GET", "/api/tours/apps");
        await page.goto(home.path);
        expect(await (await asked).json()).toEqual({ show: "welcome" });

        // 1. What an app is, the card taking the focus, beside the sidebar (on a phone, opened for it).
        const what = card(page, "What an app is");
        await expect(what).toBeVisible();
        await expect(what).toBeFocused();
        await expect(what).toHaveAttribute("aria-modal", "false");
        await expect(what.locator(".mb-tour-card__count")).toHaveText("Step 1 of 6");
        await expect(what.locator(".mb-tour-card__body")).toHaveText(
          "An app is a small program in your home, like Calendar. You open it to see and change things, and your bots can use it for you."
        );
        await expect(page.locator('[data-tour="botapp-center"]:visible')).toHaveCount(1);
        await expect(page.locator(".mb-tour__spot")).toBeVisible();
        await keepShot(page, shotPath(testInfo, `apps-tour-what-${size.width}.png`), { animations: "disabled" });

        // 2. One of many, by Enter on the card.
        await page.keyboard.press("Enter");
        const many = card(page, "One of many");
        await expect(many).toBeFocused();
        await expect(many.locator(".mb-tour-card__body")).toHaveText(
          "BotApp Center has more to add from Get BotApps, and the Builder makes a new one whenever you ask it in a chat."
        );

        // 3. Calendar opened for real; the tour waits, then shows the bar it waits in.
        await many.getByRole("button", { name: "Next" }).click();
        const open = card(page, "Open Calendar");
        await expect(open).toBeVisible();
        await open.getByRole("button", { name: "Open Calendar" }).click();
        const bar = card(page, "Open apps wait at the bottom");
        await expect(bar).toBeVisible();
        await expect(page.locator('[data-tour="app-bar-calendar"]')).toBeVisible();
        await keepShot(page, shotPath(testInfo, `apps-tour-bar-${size.width}.png`), { animations: "disabled" });

        // 4. Ask Planner, pressed inside Calendar.
        await bar.getByRole("button", { name: "Next" }).click();
        const ask = card(page, "Ask Planner");
        await expect(ask.locator(".mb-tour-card__body")).toHaveText("Planner is Calendar's own bot. Press Ask Planner to chat with it right inside the app.");
        await calendar(page).locator('[data-tour="app-ask-bot"]').click();
        await expect(ask.locator(".mb-tour-card__body")).toHaveText("Planner's chat is open beside Calendar. Ask it about your days, such as what's on this week.");

        // 5. The suggested message, in the chat's box for the person to send; the bot adds the event, shown in Calendar.
        await ask.getByRole("button", { name: "Next" }).click();
        const chat = card(page, "Use it from any chat");
        await expect(chat).toBeVisible();
        await expect(shell.composer(page)).toHaveValue(SUGGESTION);
        // Go to the message, from the keyboard: Enter on the card puts the focus in the message box, its text kept and the
        // caret at its end.
        await expect(chat).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(shell.composer(page)).toBeFocused();
        await expect(shell.composer(page)).toHaveValue(SUGGESTION);
        expect(await shell.composer(page).evaluate((box: HTMLTextAreaElement) => [box.selectionStart, box.selectionEnd])).toEqual([SUGGESTION.length, SUGGESTION.length]);
        await keepShot(page, shotPath(testInfo, `apps-tour-chat-${size.width}.png`), { animations: "disabled" });
        await shell.chat(page).getByRole("button", { name: "Send message" }).click();
        await expect(shell.chat(page).getByText("Done: Lunch with Sam is in your calendar for tomorrow at 1pm.", { exact: true })).toBeVisible({ timeout: 30_000 });
        const there = card(page, "There it is");
        await expect(there).toBeVisible({ timeout: 30_000 });
        await expect(there.locator(".mb-tour-card__body")).toHaveText(/^Lunch with Sam is in Calendar for tomorrow at 1pm\. .+ added it from your chat\.$/u);
        await expect(calendar(page).getByText("Lunch with Sam", { exact: true }).filter({ visible: true }).first()).toBeVisible();
        const { records } = await (await homeApi(page, home.path)).get("/app-data/tables/events/records?search=Lunch%20with%20Sam");
        expect(records.length).toBe(1);

        // 6. Closing Calendar from the bar; the bar goes with it, and the tour ends, seen.
        await there.getByRole("button", { name: "Next" }).click();
        const close = card(page, "Close it when you're done");
        await expect(close).toBeVisible();
        const calendarButton = page.locator('[data-tour="app-bar-calendar"]');
        if (size.phone) {
          await calendarButton.click({ delay: 700 });
          await page.getByRole("menuitem", { name: "Close app" }).or(page.locator(".v-overlay--active .v-list-item", { hasText: "Close app" })).first().click();
        } else {
          await calendarButton.hover();
          await calendarButton.locator(".mb-switcher__close").click();
        }
        const done = card(page, "You're all set");
        await expect(done).toBeVisible();
        await expect(page.locator('[data-tour="app-bar"]')).toHaveCount(0);
        const seen = answered(page, "POST", "/api/tours/apps/seen");
        await done.getByRole("button", { name: "Done" }).click();
        expect(await (await seen).json()).toEqual({ show: null });
        await expect(page.locator(".mb-tour-card")).toHaveCount(0);

        // Shown once: the next visit asks, and the server says it's seen.
        const again = answered(page, "GET", "/api/tours/apps");
        await page.reload();
        expect(await (await again).json()).toEqual({ show: null });
        await expect(page.locator(".mb-shell")).toBeVisible();
        await expect(page.locator(".mb-tour-card")).toHaveCount(0);
      } finally {
        await home?.remove();
        await knex.destroy();
      }
    });

    test("skipped midway it's seen and not shown again; replayed from Help it tells the server nothing", async ({ page }) => {
      const knex = connectTestDb();
      let home: Awaited<ReturnType<typeof tourHome>> | null = null;
      try {
        home = await tourHome(page, knex);
        await page.goto(home.path);
        await card(page, "What an app is").getByRole("button", { name: "Next" }).click();
        await card(page, "One of many").getByRole("button", { name: "Next" }).click();
        await expect(card(page, "Open Calendar")).toBeFocused();
        const seen = answered(page, "POST", "/api/tours/apps/seen");
        await page.keyboard.press("Escape");
        expect(await (await seen).json()).toEqual({ show: null });
        await expect(page.locator(".mb-tour-card")).toHaveCount(0);

        // Shown once: a reload asks, and nothing shows.
        const again = answered(page, "GET", "/api/tours/apps");
        await page.reload();
        expect(await (await again).json()).toEqual({ show: null });
        await expect(page.locator(".mb-shell")).toBeVisible();
        await expect(page.locator(".mb-tour-card")).toHaveCount(0);

        // Replayed from Help: no call to the tours routes, started or skipped.
        const calls = toursCalls(page);
        if (size.phone) {
          await page.goto("/?tour=apps");
          await expect(page).toHaveURL(new RegExp(`${home.path}`, "u"));
          await expect(page).not.toHaveURL(/tour=apps/u);
        } else {
          await page.locator(".mb-account").click();
          await page.getByText("Help and support", { exact: true }).hover();
          await page.getByText("Take the apps tour", { exact: true }).click();
        }
        const replay = card(page, "What an app is");
        await expect(replay).toBeVisible();
        await replay.getByRole("button", { name: "Skip tour" }).click();
        await expect(page.locator(".mb-tour-card")).toHaveCount(0);
        expect(calls).toEqual([]);
      } finally {
        await home?.remove();
        await knex.destroy();
      }
    });

    test("a what's-new tour due while Settings is open waits under it, the focus kept there, and asks once it closes", async ({ page }) => {
      const knex = connectTestDb();
      let home: Awaited<ReturnType<typeof tourHome>> | null = null;
      try {
        home = await tourHome(page, knex, "whats_new");
        const asked = answered(page, "GET", "/api/tours/apps");
        // The tour reads the home's apps as it starts, after the tours route answers.
        const appsPath = `/api${home.path}/apps`;
        let toursAnswered = false;
        const started = new Promise((resolve) => page.on("response", (response) => {
          const path = new URL(response.url()).pathname;
          if (path === "/api/tours/apps") toursAnswered = true;
          else if (toursAnswered && path === appsPath) resolve(null);
        }));
        await page.goto(`${home.path}?settings=general`);
        expect(await (await asked).json()).toEqual({ show: "whats_new" });
        await expect(settings(page)).toBeVisible();
        // Started under Settings: still no card, and the focus stays in Settings.
        await started;
        await drawn(page);
        await expect(page.locator(".mb-tour-card")).toHaveCount(0);
        expect(await focusInDialog(page)).toBe(true);

        await page.keyboard.press("Escape");
        await expect(settings(page)).toHaveCount(0);
        const offer = card(page, "New: apps. A 1-minute tour?");
        await expect(offer).toBeVisible();
        await expect(offer).toBeFocused();
        await offer.getByRole("button", { name: "Take the tour" }).click();
        await expect(card(page, "What an app is")).toBeFocused();
      } finally {
        await home?.remove();
        await knex.destroy();
      }
    });

    test("Settings opened midway pauses the tour, and closing it resumes at the same step", async ({ page }) => {
      const knex = connectTestDb();
      let home: Awaited<ReturnType<typeof tourHome>> | null = null;
      try {
        home = await tourHome(page, knex);
        await page.goto(home.path);
        await card(page, "What an app is").getByRole("button", { name: "Next" }).click();
        await expect(card(page, "One of many")).toBeFocused();

        await page.keyboard.press("Control+Comma");
        await expect(settings(page)).toBeVisible();
        await expect(page.locator(".mb-tour-card")).toHaveCount(0);
        // Settings takes the focus once it has opened, and the tour takes nothing back while it's open.
        await expect.poll(() => focusInDialog(page)).toBe(true);
        await drawn(page);
        expect(await focusInDialog(page)).toBe(true);

        await page.keyboard.press("Escape");
        await expect(settings(page)).toHaveCount(0);
        await expect(card(page, "One of many")).toBeFocused();
        await expect(card(page, "One of many").locator(".mb-tour-card__count")).toHaveText("Step 2 of 6");
      } finally {
        await home?.remove();
        await knex.destroy();
      }
    });
  });
}
