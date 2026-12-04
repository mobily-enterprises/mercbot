// A ready-made app's script run as one of its own tests (scriptChecks.js), on the test's script pool, with each record
// call it makes kept as the script makes it.
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

/**
 * Runs template `templateKey`'s script `scriptKey` on `pool` as a test of its own with `test`'s input, records and
 * answers (ai, docs, connected, today), and no expect: a run that returns something is "failed" with what it got, which
 * is what's wanted. What it returned, and its record calls in order, each `{ operation, args }`; a run that failed
 * otherwise throws.
 * @param {{ run: Function }} pool createScriptPool's
 * @param {string} templateKey
 * @param {string} scriptKey
 * @param {object} test
 */
export async function runTemplateScript(pool, templateKey, scriptKey, test) {
  const template = __testables.TEMPLATES.find((entry) => entry.key === templateKey);
  const script = template.scripts.find((entry) => entry.key === scriptKey);
  const calls = [];
  const counting = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        if (group === "records") calls.push({ operation, args });
        return job.call(group, operation, args);
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...script, tests: [{ name: "counted", ...test }] }, templateTables(template));
  if (result.error) throw new Error(`${templateKey}.${scriptKey}: ${result.error}`);
  return { value: result.got ?? null, calls };
}
