import { judgeNewApp } from "./helpers.mjs";
// One of five kinds of app made from scratch (D-334): a room booking app, where a room is never booked twice at once.
export const builder = true;
export const prompt = "Please make me an app for booking our meeting rooms. We have a few rooms, each with a name and how many people it seats. A booking is for one room, with a start and an end time, and it should say who booked it. Two bookings of the same room must never overlap.";
export async function judge(ctx) {
  return judgeNewApp(ctx, {
    also: ({ tables, scripts }) => (tables.some((table) => table.options?.noOverlap) || scripts.some((script) => script.kind === "rule") ? null : "nothing stops a double booking")
  });
}
