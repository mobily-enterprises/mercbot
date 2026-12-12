import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { at, day } from "../support/templateTests.mjs";

// Event sign-ups' Going totals and its Sign-ups list, read as the owner reads them on a fresh install.

/** A sign-up for `event`: its name, and the status, guests and day it signed up given. */
const signUp = (gate, ctx, event, name, values) => gate.create(ctx, "signups", { event: event.id, name, email: `${name.toLowerCase()}@example.com`, ...values });

test("an event's Going counts the sign-ups going to it and adds up their guests, leaving out the waiting list", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "event_signups", "signups-going");
  const fair = await gate.create(ctx, "events", { title: "Summer fair", starts: at(5), status: "Confirmed", signups_open: true });
  const quiz = await gate.create(ctx, "events", { title: "Quiz night", starts: at(9), status: "Confirmed", signups_open: true });
  await signUp(gate, ctx, fair, "Rosa", { status: "Going", guests: 1 });
  await signUp(gate, ctx, fair, "Omar", { status: "Going", guests: 0 });
  await signUp(gate, ctx, fair, "Kim", { status: "Waiting list", guests: 3 });
  await signUp(gate, ctx, quiz, "Lea", { status: "Going", guests: 5 });

  const { totals } = await query("event", "count", { id: String(fair.id) });
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Going", 2, 1]]);
});

test("Sign-ups lists the newest sign-up first", async (context) => {
  const { gate, ctx, shown } = await freshTemplateApp(context, "event_signups", "signups-newest");
  const fair = await gate.create(ctx, "events", { title: "Summer fair", starts: at(5), status: "Confirmed", signups_open: true });
  await signUp(gate, ctx, fair, "Rosa", { status: "Going", signed_up: day(-3) });
  await signUp(gate, ctx, fair, "Omar", { status: "Going", signed_up: day(-1) });
  await signUp(gate, ctx, fair, "Kim", { status: "Waiting list", signed_up: day(-2) });

  assert.deepEqual(await shown("signups", "signups_shown", "name"), ["Omar", "Kim", "Rosa"]);
});
