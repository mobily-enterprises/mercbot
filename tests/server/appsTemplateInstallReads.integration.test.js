import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { appsHome, startAppsOnce } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";

// A template's install saves its scripts to the app's draft as one piece of work: the app, its home and its draft are
// read once for all of them, so an install with twice the scripts reads them no more often.

const { TEMPLATES } = __testables;
const HABITS = TEMPLATES.findIndex((template) => template.key === "habits");
const WHOLE = TEMPLATES[HABITS];
const fileCleanup = cleanupStack({ after });
let shared = null;
before(async () => {
  shared = await startAppsOnce();
  fileCleanup.after(() => shared.stop());
});

/**
 * The statements reading the app, its home and its draft that installing Habit tracker sends, its scripts given `copies`
 * more copies each (named apart): its draft, which uses its own, saves the same either way.
 */
async function installReads(context, copies) {
  const scripts = [...WHOLE.scripts, ...Array.from({ length: copies }, (_, copy) => WHOLE.scripts.map((script) => ({ ...script, key: `${script.key}_copy_${copy + 2}` }))).flat()];
  TEMPLATES[HABITS] = { ...WHOLE, scripts };
  context.after(() => { TEMPLATES[HABITS] = WHOLE; });
  const home = await appsHome(context, { slug: `install-reads-${copies}`, shared });
  const ctx = await asOwner(home);
  return queriesDuring(home.knex, async () => {
    const { errors } = await home.apps.installTemplate(ctx, "habits");
    assert.deepEqual(errors, []);
  }, { matching: /from "(apps|workspaces|app_versions)"/u });
}

test("installing a template reads its app, home and draft as often with twice the scripts", async (context) => {
  const few = await installReads(context, 0);
  const many = await installReads(context, 1);
  assert.ok(WHOLE.scripts.length >= 4 && few >= 1, String(few));
  assert.equal(many, few);
});
