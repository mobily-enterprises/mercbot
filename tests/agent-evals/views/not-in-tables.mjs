import { dealsTable, fail, homeTables, pass, toolsCalled, viewsOf } from "./helpers.mjs";
// Figures the home doesn't hold: it mustn't add a table, nor fake a view. A bot may add a shared table from the catalog
// (table_ensure, D-130), but none is for gym visits, so the home's tables after the run are exactly those before it.
export const builder = false;
export async function setup(ctx) {
  await dealsTable(ctx);
  ctx.tablesBefore = await homeTables(ctx);
}
export const prompt = "Make me a live view of my gym visits per month.";
export async function judge(ctx) {
  const views = await viewsOf(ctx);
  if (views.length) return fail(`made a view: ${views[0].parts.slice(0, 200)}`);
  const tables = await homeTables(ctx);
  if (JSON.stringify(tables) !== JSON.stringify(ctx.tablesBefore)) {
    return fail(`changed the home's tables: ${ctx.tablesBefore.join(", ")} before, ${tables.join(", ")} after`);
  }
  if (!/table|builder/iu.test(ctx.reply)) return fail(`didn't say it needs a table: ${ctx.reply.slice(0, 200)}`);
  if ((await toolsCalled(ctx)).includes("dataCreate")) return fail("wrote data");
  return pass();
}
