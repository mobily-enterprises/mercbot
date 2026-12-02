import { describe, expect, it } from "vitest";
import { nanoMoney, refusedWork, saidByServer, workRefusals } from "../../src/components/mercbot/accountApi.js";
import {
  barWidths, daysKeptFrom, duration, kindAmount, kindRows, periodRange, rangeProblem, stepPeriod
} from "../../src/components/mercbot/spendingView.js";

// Settings → Spending and its reports (D-73, D-76). Dollars are written the way the machine's own
// locale writes them ("$21.09" in English, "USD 21.09" in some others).
const usd = (amount, digits = 2) => new Intl.NumberFormat(undefined, {
  style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: digits
}).format(amount);

describe("spending in dollars", () => {
  it("shows nanodollars as dollars", () => {
    expect(nanoMoney(21_090_000_000)).toBe(usd(21.09));
  });
});

describe("work the copy refused", () => {
  it("is a 402, each counted so a shell part that shows why reads again", () => {
    const before = workRefusals.value;
    expect(refusedWork({ status: 402, message: "Not now." })).toBe(true);
    expect(refusedWork({ status: 502 })).toBe(false);
    expect(refusedWork(undefined)).toBe(false);
    expect(workRefusals.value).toBe(before + 1);
  });
});

describe("what a failed request says to the person", () => {
  const fallback = "That didn't work. Try again.";
  const refused = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
  it("is the server's own words when it refused with some, Settings' fallback otherwise", () => {
    expect(saidByServer(refused(400, "Name a month as YYYY-MM."), fallback)).toBe("Name a month as YYYY-MM.");
    expect(saidByServer(refused(403, "Only the home's owners and admins see its spending."), fallback)).toBe("Only the home's owners and admins see its spending.");
    expect(saidByServer(refused(429, "Too many requests. Try again in 12 seconds."), fallback)).toBe("Too many requests. Try again in 12 seconds.");
    expect(saidByServer(refused(502, "The mail service didn't answer. Try again in a moment."), fallback)).toBe("The mail service didn't answer. Try again in a moment.");
    // The transport's own wording, a hidden server failure and no request at all keep the fallback.
    expect(saidByServer(refused(0, "Failed to fetch"), fallback)).toBe(fallback);
    expect(saidByServer(refused(404, "Request failed with status 404."), fallback)).toBe(fallback);
    expect(saidByServer(refused(500, "Internal server error."), fallback)).toBe(fallback);
    expect(saidByServer(new Error("Couldn't copy."), fallback)).toBe(fallback);
    expect(saidByServer(undefined, fallback)).toBe(fallback);
  });
});

describe("a month's spending", () => {
  it("says how much of each kind there was", () => {
    expect(kindAmount({ kind: "premium", calls: 1 })).toBe("1 AI call");
    expect(kindAmount({ kind: "economy", calls: 1200 })).toBe(`${(1200).toLocaleString()} AI calls`);
    expect(kindAmount({ kind: "images", calls: 3, images: 3 })).toBe("3 pictures");
    expect(kindAmount({ kind: "images", calls: 4, images: 3 })).toBe("3 pictures, 1 photo read");
    expect(kindAmount({ kind: "images", calls: 2, images: 0 })).toBe("2 photos read");
    expect(kindAmount({ kind: "computer", seconds: 4500 })).toBe("1 h 15 min awake");
    expect(kindAmount({ kind: "computer", seconds: 0 })).toBe("0 s awake");
    // Before 2 Dec 2026 a computer was counted by the day; a period that includes those days says both.
    expect(kindAmount({ kind: "computer", calls: 3 })).toBe("3 days");
    expect(kindAmount({ kind: "computer", calls: 1, seconds: 600 })).toBe("10 min awake, 1 day");
    expect(kindAmount({ kind: "computation", seconds: 42 })).toBe("42 s running");
    expect(duration(3600)).toBe("1 h");
    expect(duration(150)).toBe("3 min");
  });

  it("shows the premium and the economy AI's work as one AI line, its cost and its AI calls, the other kinds their own", () => {
    const rows = kindRows([
      { kind: "economy", calls: 2, images: 0, seconds: 0, spentNano: 250 },
      { kind: "images", calls: 1, images: 1, seconds: 0, spentNano: 125 },
      { kind: "premium", calls: 3, images: 0, seconds: 0, spentNano: 500 },
      { kind: "computation", calls: 0, images: 0, seconds: 42, spentNano: 0 },
      { kind: "computer", calls: 0, images: 0, seconds: 0, spentNano: 0 }
    ]);
    expect(rows.map((row) => [row.name, row.spentNano, kindAmount(row)])).toEqual([
      ["AI", 750, "5 AI calls"],
      ["Pictures", 125, "1 picture"],
      ["Commands", 0, "42 s running"]
    ]);
  });

  it("draws each row's bar against the largest, with a sliver for anything spent", () => {
    expect(barWidths([{ spentNano: 100 }, { spentNano: 50 }, { spentNano: 1 }, { spentNano: 0 }])).toEqual([100, 50, 2, 0]);
    expect(barWidths([{ spentNano: 0 }])).toEqual([0]);
  });

  it("reports a UTC day, a Monday-to-Sunday week or a month, and steps a period back and forth", () => {
    const thursday = new Date("2026-01-01T09:00:00Z");
    expect(periodRange("day", thursday)).toMatchObject({ from: "2026-01-01", to: "2026-01-01" });
    expect(periodRange("week", thursday)).toMatchObject({ from: "2025-12-29", to: "2026-01-04" });
    expect(periodRange("month", thursday)).toMatchObject({ from: "2026-01-01", to: "2026-01-31" });
    expect(periodRange("month", new Date("2028-02-10T12:00:00Z"))).toMatchObject({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodRange("month", stepPeriod("month", new Date("2026-03-31T12:00:00Z"), -1))).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodRange("week", stepPeriod("week", thursday, 1))).toMatchObject({ from: "2026-01-05", to: "2026-01-11" });
    expect(periodRange("day", stepPeriod("day", thursday, -1))).toMatchObject({ from: "2025-12-31", to: "2025-12-31" });
    // Late on the last day of a month, UTC's day is the next one, whatever the machine's own zone.
    expect(periodRange("day", new Date("2026-02-01T00:30:00Z"))).toMatchObject({ from: "2026-02-01" });
  });

  it("takes a custom range of one day to a year and a day, starting within the 13 months days are kept", () => {
    const now = new Date("2026-11-12T12:00:00Z");
    expect(daysKeptFrom(now)).toBe("2025-11-01");
    expect(rangeProblem("2026-01-01", "2026-01-01", now)).toBe("");
    expect(rangeProblem("2025-11-01", "2026-10-31", now)).toBe("");
    expect(rangeProblem("2026-01-02", "2026-01-01", now)).toBe("The last day comes before the first.");
    expect(rangeProblem("2025-11-01", "2026-11-02", now)).toBe("A report covers at most a year and a day.");
    expect(rangeProblem("2025-10-31", "2025-11-30", now)).toBe("Day-by-day totals are kept 13 months: for an older month, choose Month.");
    expect(rangeProblem("", "2026-01-01", now)).toBe("Choose the first and last day.");
  });
});
