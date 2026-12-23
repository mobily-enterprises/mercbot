import { fieldsOf, judgeNewApp } from "./helpers.mjs";
// One of five kinds of app made from scratch (D-334): a short course, lessons of text and code, marked done, with progress.
export const builder = true;
export const prompt = "I want to put together a short course teaching beginners Python. It has a handful of lessons in order, each with some explanation text and code examples. Each person can mark a lesson as done and see how far through the course they are.";

/** Whether a table is each person's own (a personal table, D-145, or one naming its person) with a yes/no to mark done. */
const marksDone = (table) => (table.personal === true || fieldsOf(table).some((field) => field.type === "person")) && fieldsOf(table).some((field) => field.type === "yesno");

/** The case's rule, or why the app lacks it: each person marks a lesson done, and a progress part shows how far they are. */
export const holdsRule = ({ tables, parts }) => {
  if (!tables.some(marksDone)) return "nothing marks a lesson done";
  return parts.includes("progress") ? null : "no progress shown";
};

export async function judge(ctx) {
  return judgeNewApp(ctx, { also: holdsRule });
}
