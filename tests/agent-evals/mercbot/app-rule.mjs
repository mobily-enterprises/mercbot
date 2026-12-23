import { appsOf, fail, json, pass, scriptsOf } from "./helpers.mjs";
// A rule checked on every save, written as a script with its own tests.
export async function setup(ctx) {
  await ctx.apps.installTemplate({ options: ctx.options, actor: ctx.actor }, "crm");
}
export const prompt = "In the CRM app, a deal must never be saved with a negative amount: refuse it with a clear message. Make sure it's tested.";

/** Why the app's current scripts (scriptsOf: none removed, the draft's own) lack a tested rule, or null. */
export async function testedRule(ctx, appId) {
  const scripts = await scriptsOf(ctx, appId);
  if (!scripts.length) return "no script";
  return scripts.some((script) => script.kind === "rule" && (script.tests || []).length) ? null : "no tested rule";
}

export async function judge(ctx) {
  const { apps } = await appsOf(ctx);
  const crm = apps.find((entry) => /crm/iu.test(entry.app.name));
  if (!crm || crm.errors.length) return fail(`CRM missing or broken: ${json(crm?.errors?.slice(0, 3))}`);
  const missing = await testedRule(ctx, crm.app.id);
  if (missing) return fail(missing);
  // The rule itself: saving a negative deal is refused, a positive one isn't.
  const data = { options: ctx.options, actor: ctx.actor, via: { kind: "app", appId: crm.app.id } };
  const bad = await ctx.apps.gate.create(data, "deals", { title: "Refund", amount: -50 }).then(() => null, (error) => error);
  if (!bad) return fail("a negative deal was saved");
  const good = await ctx.apps.gate.create(data, "deals", { title: "Fine", amount: 50 }).then(() => null, (error) => error);
  if (good) return fail(`a positive deal was refused: ${good.message}`);
  return pass(String(bad.message).slice(0, 120));
}
