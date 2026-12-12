// A ready-made app's script run as one of its own tests (scriptChecks.js), on the test's script pool, with each record
// call it makes kept as the script makes it.
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

/**
 * Runs template `templateKey`'s script `scriptKey` on `pool` as a test of its own with `test`'s input, records and
 * answers (ai, docs, connected, today), and no expect: a run that returns something is "failed" with what it got, which
 * is what's wanted. What it returned, and its record calls in order, each `{ operation, args }`; a run that failed
 * otherwise throws. `answer`, when given, answers a host call by what it's asked (a mail read by its position), before the
 * test's own answers: whatever it returns but undefined is the call's answer. It is also handed the test's own answerer
 * (`call`), to answer through it.
 * @param {{ run: Function }} pool createScriptPool's
 * @param {string} templateKey
 * @param {string} scriptKey
 * @param {object} test
 * @param {(group: string, operation: string, args: unknown[], call: Function) => unknown} [answer]
 */
export async function runTemplateScript(pool, templateKey, scriptKey, test, answer = () => undefined) {
  const template = __testables.TEMPLATES.find((entry) => entry.key === templateKey);
  const script = template.scripts.find((entry) => entry.key === scriptKey);
  const calls = [];
  const counting = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        if (group === "records") calls.push({ operation, args });
        const answered = answer(group, operation, args, job.call);
        return answered === undefined ? job.call(group, operation, args) : answered;
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...script, tests: [{ name: "counted", ...test }] }, templateTables(template));
  if (result.error) throw new Error(`${templateKey}.${scriptKey}: ${result.error}`);
  return { value: result.got ?? null, calls };
}

/**
 * runTemplateScript's `answer` for the losing tap of two at once, both having found no record yet (D-218): the first
 * create on `table` finds the other tap's made a moment before, so that one is made (the same values) and this one is
 * refused, as the data gate refuses a second record a key allows one of.
 * @param {string} table
 */
export function losingTheRace(table) {
  let raced = false;
  return (group, operation, args, call) => {
    if (raced || group !== "records" || operation !== "create" || args[0] !== table) return undefined;
    raced = true;
    return Promise.resolve(call(group, operation, args)).then(() => {
      throw new Error("that record already has one, and it can have only one.");
    });
  };
}
