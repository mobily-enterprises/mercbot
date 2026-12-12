import { HOME, MADE_UP, connectTestDb, expect, homeApi, test, type Page } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";
import { newPeople, newStamp } from "../support/homes.mjs";
import { setTestPreviewTime } from "../support/testPreviewClock.mjs";

// The Calendar app (D-214): an event of its own is on Today and the agenda, and its page's Change saves a new title
// (a local event changes here; a linked one would change in Google first, which the template's script tests prove).
// The app, its events and anything else it brought are taken away when the test ends (tests/support/homeAdditions.mjs).
// Runs on the Test Preview target: vibe64-helper playwright --target test-app test tests/e2e/calendar-app.spec.ts
test.use({ apiGuard: true });

// Today is the server's (the day screen's script and the agenda's today() read it): the Test Preview's and the page's time
// held at this moment (testPreviewClock.mjs), so the event is on Today whatever day and hour the test runs at.
const TODAY = new Date("2026-06-15T09:00:00.000Z");

let knex: ReturnType<typeof connectTestDb>;
let additions: Awaited<ReturnType<typeof homeAdditions>>;
/** The people a test made, removed after it with their memberships. */
let people: string[] = [];
test.beforeEach(async () => {
  knex = connectTestDb();
  additions = await homeAdditions(knex);
  people = [];
});
// After each test, a timed-out one too: the Test Preview's time is the real one again, for the next spec on it.
test.afterEach(async ({ page }) => {
  // Off the app first, so its open page isn't left reading an app that's gone.
  if (page.url() !== "about:blank") await page.goto("about:blank");
  await setTestPreviewTime(knex, null);
  await additions.remove(knex);
  if (people.length) await knex("users").whereIn("id", people).del();
  await knex.destroy();
});

test("an event of the home's own shows on Today and the agenda, and Change saves a new title", async ({ page }) => {
  await setTestPreviewTime(knex, TODAY);
  await page.clock.install({ time: TODAY });
  const api = await homeApi(page);
  // Installed, it is published at once (D-293).
  const { app, published, publishError } = await api.post("/apps-templates/calendar/install", { again: true });
  expect(published, publishError).toBe(true);
  // At 10:00 that day, in the home's time zone (UTC: the fixtures set none).
  const answer = await api.post("/app-data/tables/events/records", {
    values: { title: "Dentist", starts: "2026-06-15T10:00:00.000Z", ends: "2026-06-15T10:30:00.000Z", status: "Confirmed" }
  });
  const event = answer.record ?? answer;

  await page.goto(`${HOME}/apps/${app.slug}/day`);
  await expect(page.getByRole("main").getByText("Dentist", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await page.goto(`${HOME}/apps/${app.slug}/upcoming`);
  await page.getByRole("main").getByText("Dentist", { exact: true }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/apps/${app.slug}/event/${event.id}(\\?|$)`, "u"));
  // The event's own Change, in the bar over its page; App details' closed drawer has a Change of its own (the app's
  // picture), inert while closed.
  await page.getByRole("banner").getByRole("button", { name: "Change", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /Title/u }).fill("Dentist at the new clinic");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Changed.")).toBeVisible();
  await expect(page.getByRole("main").getByText("Dentist at the new clinic").filter({ visible: true }).first()).toBeVisible();
});

/** The Calendar app installed from its template and published, as the Apps screen does it: its address. */
async function calendarApp(page: Page) {
  const api = await homeApi(page);
  // Installed, it is published at once (D-293).
  const { app, published, publishError } = await api.post("/apps-templates/calendar/install", { again: true });
  expect(published, publishError).toBe(true);
  return String(app.slug);
}

// The Calendars part's layer answers are made up here (the Test Preview's Google stand-in has no Calendar): a Google
// account's calendars as the layer lists them (calendarSync.js `available`), each linked as `linked` with `status`.
const ACCOUNT = "pat@example.com";
const calendarOf = (id: string, name: string, primary: boolean, linked: string | null = null, status: Record<string, unknown> | null = null) =>
  ({ provider: "Google", account: ACCOUNT, id, name, colour: "#9fe1e7", primary, writable: true, linked, status });
const syncedNow = (more: Record<string, unknown> = {}) => ({ synced: new Date().toISOString(), live: true, problem: "", liveProblem: "", eventsIn: 0, ...more });
const refusal = (error: string, code: string) =>
  ({ status: 422, contentType: "application/json", headers: { [MADE_UP]: "1" }, body: JSON.stringify({ error, code }) });

// The Calendars part (D-246) on its screen: its loading card is the size and place of the card that arrives (an account
// with its main calendar and two others); Tab goes switch to switch and Space links one, the focus staying on it; a
// link the layer refuses is said in its words by the frame, the switch left off; and a first read refused says the part
// couldn't read, with Try again.
test("the Calendars part's loading card is the card that arrives, Space links a calendar keeping the focus, and refusals are said in the layer's words", async ({ page }) => {
  let release = () => {};
  try {
    const slug = await calendarApp(page);
    let kidsLinked = false;
    let refuse: "" | "link" | "read" = "";
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const links: unknown[] = [];
    await page.route(`**/api${HOME}/apps/${slug}/calendars`, async (route) => {
      const { op, input } = route.request().postDataJSON();
      if (refuse === "link" && op === "link") return route.fulfill(refusal("This calendar is being linked by someone else right now: try again in a moment.", "apps_calendars_refused"));
      if (refuse === "read" && op === "available") return route.fulfill(refusal("Google Calendar signed this account out.", "apps_calendars_refused"));
      if (op === "link") {
        links.push(input);
        kidsLinked = true;
        return route.fulfill({ json: { done: true, id: "9" } });
      }
      if (op !== "available") return route.fallback();
      await held;
      const kids = kidsLinked ? calendarOf("kids@group", "Kids", false, "9", syncedNow()) : calendarOf("kids@group", "Kids", false);
      return route.fulfill({ json: { calendars: [calendarOf(ACCOUNT, "Pat", true), calendarOf("family@group", "Family", false), kids], problems: [] } });
    });
    await page.goto(`${HOME}/apps/${slug}/calendars`);
    const part = page.getByRole("region", { name: "Your calendars" });
    const loading = part.getByRole("status").filter({ hasText: "Reading your calendars…" });
    await expect(loading).toBeVisible();
    const before = (await loading.boundingBox())!;
    release();
    // The account's card, named by its account and provider: what's checked is its box.
    const card = part.getByRole("group", { name: `${ACCOUNT}, Google Calendar`, exact: true });
    await expect(card).toBeVisible();
    await expect(loading).toHaveCount(0);
    const after = (await card.boundingBox())!;
    expect([Math.round(after.y), Math.round(after.height)], "the card where its loading card was, as tall").toEqual([Math.round(before.y), Math.round(before.height)]);

    // From the keyboard: Tab goes switch to switch, and Space links Kids, the focus staying on its switch.
    await part.getByRole("switch", { name: `Link Pat, ${ACCOUNT}` }).focus();
    await page.keyboard.press("Tab");
    const family = part.getByRole("switch", { name: `Link Family, ${ACCOUNT}` });
    await expect(family).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(part.getByRole("switch", { name: `Link Kids, ${ACCOUNT}` })).toBeFocused();
    await page.keyboard.press("Space");
    const kids = part.getByRole("switch", { name: `Unlink Kids, ${ACCOUNT}` });
    await expect(kids).toHaveAttribute("aria-checked", "true");
    await expect(kids).toBeFocused();
    expect(links).toEqual([{ provider: "Google", account: ACCOUNT, id: "kids@group", name: "Kids", colour: "#9fe1e7" }]);

    // A link the layer refuses: its words, from the frame; the switch stays off, with the focus.
    refuse = "link";
    await family.focus();
    await page.keyboard.press("Space");
    await expect(page.getByText("This calendar is being linked by someone else right now: try again in a moment.")).toBeVisible();
    await expect(family).toHaveAttribute("aria-checked", "false");
    await expect(family).toBeFocused();
    expect(links).toHaveLength(1);

    // A first read refused: the part says it couldn't read them, with Try again, and the frame says why.
    refuse = "read";
    await page.reload();
    const failed = part.getByRole("alert").filter({ hasText: "Your calendars couldn't be read." });
    await expect(failed).toBeVisible();
    await expect(page.getByText("Google Calendar signed this account out.")).toBeVisible();
    refuse = "";
    await failed.getByRole("button", { name: "Try again" }).click();
    await expect(kids).toHaveAttribute("aria-checked", "true");
    await expect(failed).toHaveCount(0);
  } finally {
    release();
  }
});

// A calendar another member linked (D-246, layerLocks.js keeperStatus), as a member who didn't link it sees it: it says
// who linked it and why its switch is read-only, and pressing that switch sends nothing. The layer's answer is made up
// (the Test Preview's one person is the home's owner, who may unlink anything); Kim is a member of the test's own.
test("a calendar another member linked says who linked it, and its switch doesn't unlink it", async ({ page }) => {
  const stamp = newStamp();
  const slug = await calendarApp(page);
  const { id: homeId } = await knex("workspaces").where({ slug: "you" }).first("id");
  const [kimId] = await newPeople({ knex }, [`Kim ${stamp}`], { stamp });
  people.push(kimId);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: kimId, role_sid: "member", status: "active" });
  const asked: string[] = [];
  await page.route(`**/api${HOME}/apps/${slug}/calendars`, async (route) => {
    const { op } = route.request().postDataJSON();
    asked.push(op);
    if (op !== "available") return route.fallback();
    const school = calendarOf("school@group", "School", false, "12", syncedNow({ eventsIn: 3, linkedBy: kimId, byYou: false, yours: false }));
    return route.fulfill({ json: { calendars: [calendarOf(ACCOUNT, "Pat", true), school], problems: [] } });
  });
  await page.goto(`${HOME}/apps/${slug}/calendars`);
  const part = page.getByRole("region", { name: "Your calendars" });
  const school = part.getByRole("switch", { name: `Unlink School, ${ACCOUNT}` });
  const why = `Linked by Kim ${stamp}: only they, or an owner or admin, can unlink it or choose it for new events.`;
  await expect(school).toHaveAttribute("aria-checked", "true");
  await expect(school).toHaveAttribute("aria-disabled", "true");
  await expect(school).toHaveAccessibleDescription(why);
  await expect(part.getByText(why)).toBeVisible();
  await expect(part.getByRole("button", { name: "Put new events here: School" })).toHaveCount(0);

  await school.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(school).toBeFocused();
  await expect(school).toHaveAttribute("aria-checked", "true");
  expect(asked.filter((op) => op !== "available")).toEqual([]);
});
