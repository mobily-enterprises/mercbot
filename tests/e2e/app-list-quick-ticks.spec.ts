import type { Knex } from "knex";
import { HOME, connectTestDb, expect, homeApi, test } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";

// Ticking things off quickly in an app's list never drops a tick (AppList.vue). The owner on the live app: in a shop,
// Milk ticked, the list moved, and Eggs ticked a moment later stayed unticked; Bread, after it, ticked. The Shopping
// template's way round a shop lists what to get area by area and ends with what was got there today, ticked, so a tick
// moves its row to the end and the rows under it up. Its rows are a script's, with no id of their own, so each keeps
// its place on the page (appListItems.js listEntries) and the next row takes the checkbox the tick was made on: that
// checkbox's own input stayed ticked while the row showed Eggs unticked, and the tap on Eggs only unticked the input.
// The app is installed from the template and published, and given a shop, three things on the list and their places at
// the shop; it and everything it brought are taken away when the file ends (tests/support/homeAdditions.mjs).
// Runs on mercbot's Test Preview target: vibe64-helper playwright --target test-app test tests/e2e/app-list-quick-ticks.spec.ts
test.use({ apiGuard: true });

let knex: Knex;
let additions: Awaited<ReturnType<typeof homeAdditions>>;

test.beforeAll(async () => {
  knex = connectTestDb();
  additions = await homeAdditions(knex);
});

test.afterAll(async () => {
  await additions?.remove(knex);
  await knex?.destroy();
});

test("two things ticked one after the other on a shop's way round both end ticked, the list moving between", async ({ page }) => {
  try {
    const api = await homeApi(page);
    // Installed, it is published at once (D-293).
    const { app, published, publishError } = await api.post("/apps-templates/shopping_list/install", { again: true });
    expect(published, publishError).toBe(true);
    const create = async (table: string, values: Record<string, unknown>) => {
      const answer = await api.post(`/app-data/tables/${table}/records`, { values });
      return answer.record ?? answer;
    };
    const shop = await create("shopping_shops", { name: "Coles", position: 1 });
    // The fridges are farther from the tills than the bakery, so the walk is Milk, Eggs, then Bread.
    const things = [["Milk", "Fridges", 70], ["Eggs", "Fridges", 60], ["Bread", "Bakery", 20]] as const;
    const wants: Record<string, string> = {};
    for (const [name, area, distance] of things) {
      const item = await create("shopping_items", { name });
      await create("shopping_item_shops", { item: item.id, shop: shop.id, preference: 1, area, distance });
      wants[name] = String((await create("shopping_wants", { name, item: item.id, done: false })).id);
    }

    await page.goto(`${HOME}/apps/${app.slug}/shop/${shop.id}`);
    const main = page.getByRole("main");
    const box = (words: string) => main.getByRole("checkbox", { name: words, exact: true }).filter({ visible: true }).first();
    await expect(box("Tick Milk")).toBeVisible();
    await expect(box("Tick Eggs")).toBeVisible();

    // Milk ticks at once, while its steps run; then Eggs as soon as the list has read Milk's tick: Milk has gone to the
    // end, under Got here today, and Eggs has moved up into the place, and onto the checkbox, Milk's tick was made on.
    await box("Tick Milk").click();
    await expect(box("Untick Milk")).toBeChecked();
    await expect(main.getByText("Got here today", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await box("Tick Eggs").click();

    // Both show ticked, at the end of the way round, and Bread is still to get.
    await expect(box("Untick Eggs")).toBeChecked();
    await expect(box("Untick Milk")).toBeChecked();
    await expect(box("Tick Bread")).not.toBeChecked();
    await expect(main.locator(".app-list__item--done .app-list__title")).toHaveText(["Eggs", "Milk"]);
    // And both were bought: their wants are done, Bread's isn't. The list shows a tick at once, while its steps run on
    // the server, so the records are read once Eggs' steps have had their answer.
    const done = async () => {
      const { table, records } = await api.get("/app-data/tables/shopping_wants/records?size=50");
      const doneField = table.fields.find((field: { key: string }) => field.key === "done").id;
      return Object.fromEntries(Object.entries(wants).map(([name, id]) => [name, records.find((record: Record<string, unknown>) => String(record.id) === id)?.[doneField] === true]));
    };
    await expect.poll(done).toEqual({ Milk: true, Eggs: true, Bread: false });
  } finally {
    await page.goto("about:blank");
  }
});
