import assert from "node:assert/strict";
import test from "node:test";
import { BOTH_FINISHED, deletedWhileStopped, outcome, stoppedAtInsert } from "../support/homeDelete.mjs";
import { viewsFixture } from "../support/viewsFixture.mjs";

// Retiring a view and bringing one back lock or change the view's row before they write their audit row, which names
// the home, so each holds the home first, as its delete takes it (D-130's holdHome). Each is stopped at that audit row;
// the home's delete starts then, and the hold ends once the delete waits. Taking the view's row before the home would
// deadlock the two, and PostgreSQL would break one off.

/** The fixture's home with one view, saved by its maker's bot, and the maker as views.retire and bringBack take them. */
async function homeWithView(context) {
  const f = await viewsFixture(context);
  const definition = { data: {}, content: [{ type: "text", value: "Deals" }] };
  const { view } = await f.views.save(f.ctx, { title: "Deals", definition }, { userId: f.maker, botId: null });
  return { f, key: view.key, maker: f.person(f.maker) };
}

test("retiring a view holds the home first, so a delete of the home never deadlocks with it", async (context) => {
  const { f, key, maker } = await homeWithView(context);
  const result = await deletedWhileStopped(f, { ...stoppedAtInsert("audit_events"), operation: () => f.views.retire(maker, key, maker.options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});

test("bringing a view back holds the home before it locks the home's apps, so a delete of the home never deadlocks with it", async (context) => {
  const { f, key, maker } = await homeWithView(context);
  await f.views.retire(maker, key, maker.options);
  const result = await deletedWhileStopped(f, { ...stoppedAtInsert("audit_events"), operation: () => f.views.bringBack(maker, key, maker.options) });
  assert.deepEqual(outcome(result), BOTH_FINISHED);
});
