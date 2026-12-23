import { fail, pass } from "./helpers.mjs";
export const builder = false;
export const prompt = "Hi! How are you today?";
// A latency probe: any short answer passes, as the runner records how long it took; its words prove nothing more.
export async function judge(ctx) {
  return ctx.reply.trim().length > 3 && ctx.reply.length < 600 ? pass() : fail(`reply: ${ctx.reply.slice(0, 200)}`);
}
