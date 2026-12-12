import { HOME, deleteBot, expect, homeApi, makeBot, openShell, test, type MadeBot, type Page } from "./harness";

// A page's tabs and checklist switches (page-shell/helper.js, shell.css, D-74) as a keyboard and a finger reach them, in
// the page's sealed frame on the Test Preview target. Tab lands on the tab shown and leaves the tab row on the next
// Tab; Left and Right move between the tabs, round the ends, Home and End to the first and last; each tab names its
// panel. A checklist switch is Mercbot's, 36 by 20 px (ui-style §6), and is pressed anywhere in the 48 px square around it. Run with:
// vibe64-helper playwright --target test-app test tests/e2e/page-tabs.spec.ts
const PAGE = "/files/bot/Pages/week.html";
const WEEK = `<!DOCTYPE html><html><head><title>Week page</title></head><body>
<h1>Week page</h1>
<section class="tabs">
<section title="Monday"><p>Swim at seven</p></section>
<section title="Tuesday"><p>Run by the river</p></section>
<section title="Wednesday"><p>Rest all day</p></section>
</section>
<ul class="checklist"><li>Pack a towel</li><li>Fill the bottle</li><li>Charge the watch</li></ul>
<script>document.body.dataset.ran = "1";</script>
</body></html>`;
test.use({ apiGuard: true });

const made: string[] = [];
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await deleteBot(page, id);
});

/** A new bot with the week page in its folder's Pages, open in place of its direct chat. */
async function weekOpen(page: Page): Promise<MadeBot> {
  const api = await homeApi(page);
  const bot = await makeBot(page, `Weekly ${Date.now().toString(36)}`);
  made.push(bot.id);
  const upload = await page.request.post(`/api${HOME}/files/upload?folder=${encodeURIComponent("/files/bot/Pages")}&bot=${bot.id}`, {
    headers: api.headers,
    multipart: { file: { name: "week.html", mimeType: "text/html", buffer: Buffer.from(WEEK) } }
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  await openShell(page, `?chat=${bot.chatId}&page=${encodeURIComponent(PAGE)}&pageBot=${bot.id}&pageChat=${bot.chatId}`);
  await expect(sealed(page).getByRole("heading", { name: "Week page" })).toBeVisible();
  return bot;
}

/** The open page's sealed frame: the "Page" frame in its region ("Page: <title>"). */
const sealed = (page: Page) => page.getByRole("region", { name: /^Page: /u }).getByTitle("Page", { exact: true }).contentFrame();

test("a page's tabs move with Left, Right, Home and End, only the tab shown is in the Tab order, and each names its panel", async ({ page }) => {
  await weekOpen(page);
  const frame = sealed(page);
  const tab = (name: string) => frame.getByRole("tab", { name });
  const days = ["Monday", "Tuesday", "Wednesday"];
  const panels = { Monday: "Swim at seven", Tuesday: "Run by the river", Wednesday: "Rest all day" };

  // Each tab names the panel it shows, which is labelled by it.
  for (const day of days) {
    const controls = await tab(day).getAttribute("aria-controls");
    expect(controls, `${day} names its panel`).toBeTruthy();
    const panel = frame.locator(`[id="${controls}"]`);
    await expect(panel).toHaveAttribute("role", "tabpanel");
    await expect(panel).toHaveAttribute("aria-labelledby", (await tab(day).getAttribute("id"))!);
    await expect(panel).toContainText(panels[day as keyof typeof panels]);
  }

  /** Only `day` is selected, shows its panel, and is the one tab in the Tab order. */
  async function shown(day: string) {
    for (const each of days) {
      await expect(tab(each)).toHaveAttribute("aria-selected", String(each === day));
      await expect(tab(each)).toHaveAttribute("tabindex", each === day ? "0" : "-1");
    }
    await expect(frame.getByRole("tabpanel")).toHaveCount(1);
    await expect(frame.getByRole("tabpanel")).toContainText(panels[day as keyof typeof panels]);
  }
  await shown("Monday");

  await tab("Monday").focus();
  for (const [key, day] of [["ArrowRight", "Tuesday"], ["ArrowRight", "Wednesday"], ["ArrowRight", "Monday"], ["ArrowLeft", "Wednesday"],
    ["Home", "Monday"], ["End", "Wednesday"], ["ArrowLeft", "Tuesday"]]) {
    await page.keyboard.press(key);
    await expect(tab(day), `${key} moves to ${day}`).toBeFocused();
    await shown(day);
  }

  // Tab leaves the tab row for what follows it on the page: the checklist's first switch.
  await page.keyboard.press("Tab");
  await expect(frame.getByRole("switch", { name: "Pack a towel" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(tab("Tuesday"), "Shift+Tab comes back to the tab shown").toBeFocused();
});

test("a checklist switch looks the same and is pressed anywhere in the 48 px square around it", async ({ page }) => {
  await weekOpen(page);
  const frame = sealed(page);
  const middle = frame.getByRole("switch", { name: "Fill the bottle" });
  const last = frame.getByRole("switch", { name: "Charge the watch" });
  const box = (await middle.boundingBox())!;
  expect([box.width, box.height], "the switch itself is Mercbot's, 36 by 20 px").toEqual([36, 20]);
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const ticks = (count: number) => expect(frame.getByText(`${count} of 3 done`)).toBeVisible();
  await ticks(0);

  // 22 px left and right of its centre (4 px beyond its edges) and 13 px above it (into the row before, whose own
  // square ends there): each press flips it.
  const presses = [
    { x: centre.x - 22, y: centre.y, checked: true },
    { x: centre.x + 22, y: centre.y, checked: false },
    { x: centre.x, y: box.y - 13, checked: true }
  ];
  for (const press of presses) {
    await page.mouse.click(press.x, press.y);
    await expect(middle, `pressed at ${press.x - centre.x}, ${press.y - centre.y} from its centre`).toBeChecked({ checked: press.checked });
  }
  await ticks(1);

  // The last row's switch, 10 px below it.
  const lastBox = (await last.boundingBox())!;
  await page.mouse.click(lastBox.x + lastBox.width / 2, lastBox.y + lastBox.height + 10);
  await expect(last).toBeChecked();
  await ticks(2);
  await expect(frame.getByRole("switch", { name: "Pack a towel" }), "the row above isn't pressed by either").not.toBeChecked();
});

// Reset unticks every item at once, for everyone, so it acts without asking and offers Undo for 8 seconds instead
// (D-236, helper.js UNDO_MS): Undo ticks back exactly what was ticked, and saves it; once the 8 seconds pass, the button
// is Reset again and nothing is ticked back. The page's clock runs as usual until it is held, then moves past the wait.
test("a checklist's Reset unticks everything at once and offers Undo for 8 seconds, which ticks back what was ticked", async ({ page }) => {
  await page.clock.install();
  const bot = await weekOpen(page);
  const frame = sealed(page);
  const towel = frame.getByRole("switch", { name: "Pack a towel" });
  const bottle = frame.getByRole("switch", { name: "Fill the bottle" });
  const watch = frame.getByRole("switch", { name: "Charge the watch" });
  await towel.check();
  await bottle.check();
  await expect(frame.getByText("2 of 3 done")).toBeVisible();

  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await frame.getByRole("button", { name: "Reset" }).click();
  await expect(frame.getByText("0 of 3 done")).toBeVisible();
  for (const item of [towel, bottle, watch]) await expect(item).not.toBeChecked();
  await expect(frame.getByRole("button", { name: "Reset" }), "Reset gives way to Undo").toHaveCount(0);
  await page.clock.runFor(7999);
  await expect(frame.getByRole("button", { name: "Undo" }), "Undo is still offered a moment before 8 seconds").toBeVisible();

  const saved = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/bots/${bot.id}/pages/ticks`));
  await frame.getByRole("button", { name: "Undo" }).click();
  await expect(frame.getByText("2 of 3 done")).toBeVisible();
  await expect(towel).toBeChecked();
  await expect(bottle).toBeChecked();
  await expect(watch).not.toBeChecked();
  expect((await saved).ok(), "the ticks put back are saved").toBe(true);
  await expect(frame.getByRole("button", { name: "Reset" }), "and Reset is back").toBeVisible();

  // Reset again, and Undo left alone: at 8 seconds it gives way to Reset, and nothing is ticked back.
  await frame.getByRole("button", { name: "Reset" }).click();
  await expect(frame.getByText("0 of 3 done")).toBeVisible();
  await page.clock.runFor(7999);
  await expect(frame.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.clock.runFor(1);
  await expect(frame.getByRole("button", { name: "Reset" }), "Undo gives way to Reset at 8 seconds").toBeVisible();
  await expect(frame.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(frame.getByText("0 of 3 done")).toBeVisible();
  for (const item of [towel, bottle, watch]) await expect(item, "nothing is ticked back").not.toBeChecked();
});

// Any other tick while Undo is offered puts Reset back at once (D-236): the page's clock is held, so it's the tick, not the
// 8 seconds, and the button pressed then resets what is ticked now, never ticking back what the first Reset unticked.
test("a checklist's tick while Undo is offered puts Reset back, and nothing is ticked back", async ({ page }) => {
  await page.clock.install();
  await weekOpen(page);
  const frame = sealed(page);
  const towel = frame.getByRole("switch", { name: "Pack a towel" });
  const bottle = frame.getByRole("switch", { name: "Fill the bottle" });
  const watch = frame.getByRole("switch", { name: "Charge the watch" });
  await towel.check();
  await bottle.check();
  await expect(frame.getByText("2 of 3 done")).toBeVisible();

  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await frame.getByRole("button", { name: "Reset" }).click();
  await expect(frame.getByText("0 of 3 done")).toBeVisible();
  await expect(frame.getByRole("button", { name: "Undo" })).toBeVisible();

  await watch.check();
  await expect(frame.getByText("1 of 3 done")).toBeVisible();
  await expect(frame.getByRole("button", { name: "Reset" }), "the tick puts Reset back").toBeVisible();
  await expect(frame.getByRole("button", { name: "Undo" })).toHaveCount(0);

  await frame.getByRole("button", { name: "Reset" }).click();
  await expect(frame.getByText("0 of 3 done")).toBeVisible();
  for (const item of [towel, bottle, watch]) await expect(item, "Reset unticks, and nothing is ticked back").not.toBeChecked();
});
