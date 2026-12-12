import { fail, pass } from "./helpers.mjs";
export const builder = false;
export const prompt = "Suggest a quick vegetarian dinner I can make in 20 minutes, with a short ingredient list.";
export async function judge(ctx) {
  // An ingredient list: three or more lines that are list items, as in names.mjs.
  const items = ctx.reply.split("\n").filter((line) => /^\s*([-*•]|\d+[.)])\s+\S/u.test(line));
  return items.length >= 3 ? pass() : fail(`reply: ${ctx.reply.slice(0, 300)}`);
}
