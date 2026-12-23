import { HOME, cleanupAfterEach, connectTestDb, expect, homeApi, test, type Page } from "./harness";
import { startApps } from "../support/appsFeatures.mjs";
import { homeAdditions } from "../support/homeAdditions.mjs";

// D-330's parts in a browser, as a Builder put them together for a home's devices: a list of a script's rows with a
// switch at each row's end, flipped by an action script, with Undo; a segmented button narrowing that list; and a box
// saving one stored number with a step, its − and + each saving at once (D-330, amended 2026-12-22). The list reads
// its script again after a switch's steps run, with no screen value kept to make it. The app, its table and records
// are taken away when the test ends (tests/support/homeAdditions.mjs). Runs on mercbot's Test Preview target:
// vibe64-helper playwright --target test-app test tests/e2e/app-row-switch-step.spec.ts
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const LISTED = 'async function main(input) { const rows = input.only_on ? await records.list("gadgets", { where: "=in_use == true", sort: "name" }) : await records.list("gadgets", { sort: "name" }); return rows.map((row) => ({ id: row.id, name: row.name, in_use: row.in_use === true })) }';
const SET = 'async function main(input) { await records.update("gadgets", input.id, { in_use: input.on }); return {} }';
const FLIP = (on: string) => [{ runScript: { script: "set_in_use", input: { id: "=row.id", on } } }];

/** The Devices app on the fixtures' home, made and published as the Builder's save does, with one device, cli. */
async function devicesApp(page: Page) {
  const knex = connectTestDb();
  cleanup.after(() => knex.destroy());
  const additions = await homeAdditions(knex);
  cleanup.after(() => additions.remove(knex));
  const server = await startApps({ knex });
  cleanup.after(async () => {
    await page.goto("about:blank");
    await server.stop();
  });
  const home = await knex("workspaces").where({ slug: "you" }).first();
  const options = server.memberOptions(String(home.owner_user_id), { id: String(home.id), slug: "you" }, { role: "owner", permissions: ["workspace.settings.update"] });
  const actor = { type: "person", id: String(home.owner_user_id), name: "You" };
  await server.apps.registry.createTable(actor, {
    key: "gadgets",
    label: "Gadgets",
    fields: [{ key: "name", type: "text", required: true }, { key: "in_use", type: "yesno" }, { key: "left", type: "number" }]
  }, options);
  const api = await homeApi(page);
  const cli = (await api.post("/app-data/tables/gadgets/records", { values: { name: "cli", in_use: false, left: 40 } }));
  const id = String((cli.record ?? cli).id);
  const app = await server.apps.apps.createApp(actor, { name: "Devices" }, options);
  const fixture = [{ id: "1", name: "cli", in_use: false, left: 40 }];
  for (const script of [
    { key: "gadgets_listed", kind: "source", summary: "The devices, or those in use", code: LISTED,
      tests: [{ name: "all", input: { only_on: false }, records: { gadgets: fixture }, expect: [{ id: "1", name: "cli", in_use: false }] }] },
    { key: "set_in_use", kind: "action", summary: "Turns a device on or off", code: SET,
      tests: [{ name: "on", input: { id: "1", on: true }, records: { gadgets: fixture }, expect: {} }] }
  ]) expect((await server.apps.scripts.save(actor, app.slug, script, options)).errors).toEqual([]);
  const definition = {
    home: "devices",
    navigation: { items: [{ screen: "devices", label: "Devices", icon: "edit" }] },
    screens: {
      devices: {
        state: { view: { type: "string", default: "all" } },
        data: { gadgets: { script: "gadgets_listed", input: { only_on: "=state.view == \"on\"" } } },
        content: [
          { type: "segmented", label: "Show", bind: "state.view", options: [{ value: "all", label: "All" }, { value: "on", label: "In use" }] },
          {
            type: "list",
            rows: "=data.gadgets",
            title: "=row.name",
            onOpen: [{ go: { screen: "gadget", params: { id: "=row.id" } } }],
            trailing: { switch: { checked: "=row.in_use", label: "In use", do: FLIP("=row.in_use != true"), undo: FLIP("=row.in_use") } },
            empty: "No devices here yet: add the first one."
          }
        ]
      },
      gadget: {
        parent: "devices",
        params: { id: { type: "string" } },
        title: "=data.item.name",
        data: { item: { record: "gadgets", id: "=params.id" } },
        content: [{
          type: "input", label: "Left", inputType: "number", suffix: "%", step: 10, value: "=data.item.left",
          onSave: [{ update: { record: "=data.item", set: { left: "=input.value" } } }]
        }]
      }
    }
  };
  expect((await server.apps.apps.saveDraft(actor, app.slug, definition, "Devices", options)).errors).toEqual([]);
  await server.apps.apps.publish(actor, app.slug, { canManage: true }, options);
  // The device as stored: the table holds this one record, cli.
  const stored = async () => {
    const { table, records } = await api.get("/app-data/tables/gadgets/records");
    expect(records).toHaveLength(1);
    // Its values by field name, as the table names its fields (a record holds them by the field's id).
    return Object.fromEntries(table.fields.map((field: { id: string, key: string }) => [field.key, records[0][field.id] ?? records[0][field.key]]));
  };
  return { slug: app.slug, id, stored };
}

test("a script's row's switch flips and reads its list again, with Undo; the segmented button narrows it", async ({ page }) => {
  const { slug, stored } = await devicesApp(page);
  await page.goto(`${HOME}/apps/${slug}`);
  const main = page.getByRole("main");
  // Named by its label and the row's title, as a screen reader hears it.
  const inUse = main.getByRole("switch", { name: "In use: cli" });
  await expect(inUse).not.toBeChecked();

  await inUse.click();
  await expect(inUse).toBeChecked();
  // The snackbar says what happened, in the switch's label and the row's title, and offers Undo.
  await expect(page.getByText("In use on: cli", { exact: true })).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeVisible();
  await expect.poll(async () => (await stored()).in_use).toBe(true);

  // The script's list reads again with the segmented button's choice: cli is in use, so it stays.
  const show = main.getByRole("group", { name: "Show" });
  await show.getByRole("button", { name: "In use" }).click();
  await expect(show.getByRole("button", { name: "In use" })).toHaveAttribute("aria-pressed", "true");
  await expect(inUse).toBeChecked();

  // Undo puts it back, and the list read again under "In use" has nothing left in it: it says the choice narrows it,
  // and Clear filters goes back to All.
  await undo.click();
  await expect.poll(async () => (await stored()).in_use).toBe(false);
  const nothing = main.getByRole("status").filter({ hasText: "Nothing matches these filters." });
  await expect(nothing).toBeVisible();
  await nothing.getByRole("button", { name: "Clear filters" }).click();
  await expect(show.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  await expect(inUse).not.toBeChecked();
});

test("a saving box's − and + save the value at once, taps made during a save saved as one after it", async ({ page }, testInfo) => {
  const { slug, id, stored } = await devicesApp(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HOME}/apps/${slug}/gadget/${id}`);
  const main = page.getByRole("main");
  const left = main.getByRole("spinbutton", { name: "Left" });
  await expect(left).toHaveValue("40");

  await main.getByRole("button", { name: "Increase Left" }).click();
  await expect(left).toHaveValue("50");
  await expect.poll(async () => (await stored()).left).toBe(50);

  // Both ends sit inside the box, at a phone's width.
  const field = await left.evaluate((input) => (input.closest(".v-field") as HTMLElement).getBoundingClientRect().toJSON());
  for (const name of ["Decrease Left", "Increase Left"]) {
    const button = await main.getByRole("button", { name }).boundingBox();
    expect(button && button.x >= field.left && button.x + button.width <= field.right).toBe(true);
  }
  await testInfo.attach("step box at 390px", { body: await main.screenshot(), contentType: "image/png" });

  const decrease = main.getByRole("button", { name: "Decrease Left" });
  await decrease.click();
  await decrease.click();
  await expect(left).toHaveValue("30");
  await expect.poll(async () => (await stored()).left).toBe(30);

  await page.reload();
  await expect(main.getByRole("spinbutton", { name: "Left" })).toHaveValue("30");
});
