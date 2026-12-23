import { fieldsOf, judgeNewApp } from "./helpers.mjs";
// One of five kinds of app made from scratch (D-334): a habit tracker, one tick a habit a day, with a streak.
export const builder = true;
export const prompt = "Make me a habit tracker please. I want to list my habits, tick each one off once a day (never twice on the same day), and see my current streak for each habit.";

/** Whether one of a table's unique lists (uniqueTogether.js, by field ids or names) holds a link and a date together. */
function oneTickADay(table) {
  return (table.options?.unique || []).some((list) => {
    const fields = (Array.isArray(list) ? list : []).map((ref) => fieldsOf(table).find((field) => field.id === ref || field.key === ref)).filter(Boolean);
    return fields.some((field) => field.type === "link") && fields.some((field) => field.type === "date");
  });
}

/** The case's rule, or why the app lacks it: ticks unique by their habit and day together, or a rule script. */
export const holdsRule = ({ tables, scripts }) =>
  (tables.some(oneTickADay) || scripts.some((script) => script.kind === "rule") ? null : "nothing stops two ticks of a habit on one day");

export async function judge(ctx) {
  return judgeNewApp(ctx, { also: holdsRule });
}
