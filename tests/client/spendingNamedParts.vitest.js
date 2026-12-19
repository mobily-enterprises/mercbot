import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// Settings → Spending (MercbotSettingsUsage.vue) as a screen reader finds it: This month, the report, Internet today and
// how spending is counted are each a section named by its heading, and the report's totals by kind, by bot and by person
// are each a list named by its own heading, a list item for each line. The routes are stand-ins: this month and today's
// internet never answer (their parts' headings show meanwhile), the report answers the test's figures; the chart is a
// stand-in too.
const report = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    accountApi: { ...real.accountApi, usage: () => new Promise(() => {}), spending: async () => report.answer }
  };
});
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  internetApi: { today: () => new Promise(() => {}) }
}));
vi.mock("../../src/components/mercbot/MercbotSpendingChart.vue", () => ({ default: { render: () => null } }));
const { default: MercbotSettingsUsage } = await import("../../src/components/mercbot/MercbotSettingsUsage.vue");
const { default: MercbotSpendingReport } = await import("../../src/components/mercbot/MercbotSpendingReport.vue");

/** The words of the element whose id is `id`. */
const named = (html, id) => wordsIn(html, new RegExp(`\\sid="${id}"`, "u"))[0];

/** The HTML inside the `tag` element whose opening tag ends at `start`, to its own closing tag. */
function inside(html, start, tag) {
  const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gu");
  tags.lastIndex = start;
  let depth = 1;
  for (let found = tags.exec(html); found; found = tags.exec(html)) {
    depth += found[1] ? -1 : 1;
    if (!depth) return html.slice(start, found.index);
  }
  return html.slice(start);
}

describe("Settings → Spending's parts", () => {
  it("are sections named by their headings: This month, the report, Internet today and how spending is counted", async () => {
    report.answer = null;
    const { html } = await rendered(MercbotSettingsUsage, { onFailure: () => {} });
    const sections = [...html.matchAll(/<section\b[^>]*\saria-labelledby="([^"]+)"[^>]*>/gu)].map(([, id]) => named(html, id));
    const headings = [...html.matchAll(/<h3\b[^>]*>([^<]*)<\/h3>/gu)].map(([, words]) => words.trim());
    expect([sections, headings]).toEqual([
      ["This month", "Spending", "Internet today", "How spending is counted"],
      ["This month", "Spending", "Internet today", "How spending is counted"]
    ]);
  });
});

describe("a spending report's totals", () => {
  it("are a list for each of by kind, by bot and by person, named by its heading, a list item for each line", async () => {
    report.answer = {
      scope: "home",
      totalNano: 3_000_000_000,
      byKind: [{ kind: "premium", name: "AI", spentNano: 2_000_000_000, calls: 3 }, { kind: "images", name: "Pictures and photo reading", spentNano: 1_000_000_000, calls: 2, images: 2 }],
      byBot: [{ botId: "1", name: "Scout", spentNano: 3_000_000_000 }],
      byPerson: [{ userId: "2", name: "Pat", spentNano: 2_000_000_000 }, { userId: null, name: "", spentNano: 1_000_000_000 }],
      byDay: [],
      daysKept: true
    };
    const { html } = await rendered(MercbotSpendingReport, {}, async (setup) => {
      await vi.waitFor(() => expect(setup.report).not.toBe(null));
    });
    const lists = [...html.matchAll(/<div\b[^>]*\srole="list"[^>]*>/gu)].map((opening) => {
      const id = /aria-labelledby="([^"]+)"/u.exec(opening[0])?.[1];
      const lines = [...inside(html, opening.index + opening[0].length, "div").matchAll(/<div\b[^>]*\srole="listitem"[^>]*>/gu)];
      const names = wordsIn(inside(html, opening.index + opening[0].length, "div"), /class="mb-report__name"/u);
      return [named(html, id), lines.length, names];
    });
    expect(lists).toEqual([
      ["By kind", 2, ["AI", "Pictures and photo reading"]],
      ["By bot", 1, ["Scout"]],
      ["By person", 2, ["Pat", "Bots' own work"]]
    ]);
  });
});
