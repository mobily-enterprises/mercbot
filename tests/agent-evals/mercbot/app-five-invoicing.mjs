import { judgeNewApp } from "./helpers.mjs";
// One of five kinds of app made from scratch (D-334): invoicing with numbered invoices and lines of quantity × price.
export const builder = true;
export const prompt = "Can you make me an invoicing app? Each invoice gets its own number, is for one of our clients, and has a due date and a status (draft, sent, paid). An invoice has line items, each with a description, a quantity and a unit price, and the invoice shows the total.";
export async function judge(ctx) {
  return judgeNewApp(ctx, {
    also: ({ tables }) => (tables.length >= 2 ? null : "invoices and their lines aren't two tables")
  });
}
