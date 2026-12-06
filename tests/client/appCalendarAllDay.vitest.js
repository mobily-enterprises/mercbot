import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { useTimeZoneSource } from "@local/apps/shared";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppCalendar from "../../src/components/apps/AppCalendar.vue";
import { rendered } from "./ssrRendered.js";

// The quality pass (6 Dec, the person's standing rule): an all-day event is kept at midday UTC on its day, which east of
// UTC+12 (Auckland in summer, UTC+13) is already the next day, so Week and Month put it there. An event that says it's
// all day (`all_day`, the calendar layer writes it) sits on its own day in every time zone; a timed one on its day in the
// home's. The days a week reads take in the day after its last, where an all-day event of that last day sits east of
// UTC+12.
const events = { key: "events", fields: [{ key: "title", type: "text", options: {} }, { key: "starts", type: "datetime", options: {} }, { key: "all_day", type: "yesno", options: {} }] };
const records = [
  { id: 1, title: "Swim gala", starts: "2030-01-15T12:00:00.000Z", all_day: true },
  { id: 2, title: "Dentist", starts: "2030-01-14T20:00:00.000Z", all_day: false },
  { id: 3, title: "School trip", starts: "2030-01-20T12:00:00.000Z", all_day: true }
];
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-01-15T00:30:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
  useTimeZoneSource(() => "UTC");
});

async function week(zone) {
  useTimeZoneSource(() => zone);
  const shown = [];
  const runtime = {
    data: { events: records },
    loading: new Set(),
    lists: { events: { total: records.length } },
    moves: false,
    referenced: () => "events",
    queryTable: () => events,
    rowScope: (_rows, record) => ({ values: { row: record } }),
    evaluate: () => "",
    showDays: (...args) => shown.push(args.slice(2))
  };
  const props = { node: { rows: "=data.events", title: "=row.title", date: "starts", span: "week" }, path: "content/0" };
  const { html } = await rendered(AppCalendar, props, undefined, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } });
  // Each day's label with the titles of the cards under it.
  const days = [...html.replace(/<!--[^]*?-->/gu, "").matchAll(/<section[^>]*aria-label="([^"]+)"[^>]*>([^]*?)<\/section>/gu)]
    .map(([, label, inner]) => [label, records.map((record) => record.title).filter((title) => inner.includes(title))])
    .filter(([, titles]) => titles.length);
  return { days, shown };
}

describe("a calendar's all-day events", () => {
  it("sit on their own day in Auckland, beside a timed event on its day there", async () => {
    const { days, shown } = await week("Pacific/Auckland");
    expect(days).toEqual([["Tuesday, January 15", ["Swim gala", "Dentist"]], ["Sunday, January 20", ["School trip"]]]);
    expect(shown).toEqual([["2030-01-14", "2030-01-21"]]);
  });

  it("sit on their own day in Pago Pago, a timed event on its day there", async () => {
    const { days } = await week("Pacific/Pago_Pago");
    expect(days).toEqual([["Monday, January 14", ["Dentist"]], ["Tuesday, January 15", ["Swim gala"]], ["Sunday, January 20", ["School trip"]]]);
  });
});
