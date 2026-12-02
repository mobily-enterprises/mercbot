// The node suite's setup and teardown (npm test, `jskit test --databases --test-global-setup`): what every file only
// reads, done once in the run's own process, whose environment each file's process inherits. JSKIT's run gives each
// file its own copy of TEST_DB_NAME and holds the time bounds (test-time-bounds.json, JSKIT's defaults: a hang, never
// slowness); its teardown warns of the Mercbot team's bot templates not tested for how bots behave now.
import { discoverPackageMigrationDirectories } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { withoutOutsideSettings } from "./testEnv.mjs";

export async function globalSetup() {
  // From .env, the test database's connection and nothing of an outside service's; the shell's credentials emptied.
  withoutOutsideSettings(process.env, ".env");
  // Read by connectTestDatabase() in each file (testDatabase.mjs), which would otherwise read every installed package.
  process.env.MERCBOT_TEST_PACKAGE_MIGRATIONS = JSON.stringify(await discoverPackageMigrationDirectories());
}

/**
 * How many of the Mercbot team's bot templates are "Not tested yet" for how bots behave now (D-79), as a warning: the
 * real check needs real AI, which a test run doesn't have, so it never fails the run.
 */
async function templatesWarning() {
  const { behaviourFingerprint, readResults, untestedCount } = await import("../../packages/bots/src/server/templateResults.js");
  const { GALLERY } = await import("../../packages/bots/src/server/templates.js");
  const behaviour = behaviourFingerprint();
  const { total, untested, failed } = untestedCount(GALLERY, readResults(), behaviour);
  if (!untested) return null;
  return `Warning: ${untested} of the Mercbot team's ${total} bot templates are Not tested yet for how bots behave now ` +
    `(fingerprint ${behaviour})${failed ? `, ${failed} of them failing their newest check` : ""}. After changing bot ` +
    "behaviour, run npm run check:templates before publishing (D-79).";
}

export async function globalTeardown() {
  const warning = await templatesWarning();
  if (warning) console.warn(warning);
}
