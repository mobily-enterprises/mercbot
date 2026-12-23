import { reactive } from "vue";
import { vi } from "vitest";

// Stand-ins the app screens' client tests share: a screen's runtime as an app's parts read it (APP_SCREEN_KEY), and the
// browser's locale for a moment.

/** A row formula as the parts write one: `=row.<field>` reads the record, any other formula answers its own words. */
function rowFormula(setting, scope = {}) {
  if (typeof setting !== "string" || !setting.startsWith("=")) return setting;
  const key = /^=row\.(\w+)$/u.exec(setting)?.[1];
  return key ? scope.values?.row?.[key] : setting.slice(1);
}

/**
 * A screen runtime holding `rows` under `data[key]`, its list on its first page, unsorted and complete, its screen
 * reading them from a table (`screen`), nothing loading, open or asked for, its buttons' runs answering no effects
 * (`run`, a vi.fn), and formulas of the row read straight from the record (rowFormula); its row scope's table is
 * `table`. `more` adds to or replaces any of it (a part's own `filtering`, `showMore`, `evaluate`).
 * @param {object} [options]
 * @param {object[]} [options.rows]
 * @param {string} [options.key] the screen's data name for the rows
 * @param {object} [options.lists]
 * @param {object} [options.screen]
 * @param {boolean} [options.busy]
 * @param {object | null} [options.table]
 */
export function screenRuntimeDouble({
  rows = [],
  key = "all",
  lists = { [key]: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
  screen = { data: { [key]: { from: "items" } } },
  busy = false,
  table = { fields: [] },
  ...more
} = {}) {
  return reactive({
    data: { [key]: rows },
    loading: new Set(),
    attention: {},
    lists,
    dialogs: {},
    state: {},
    screen,
    busy: { value: busy },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table }),
    evaluate: rowFormula,
    ...more
  });
}

/**
 * `work`'s answer with the browser's locale `locale` while it runs (awaited when it answers a promise): dates are
 * written with whatever `toLocaleDateString(undefined, ...)` gives.
 * @template T
 * @param {string} locale
 * @param {() => T} work
 * @returns {T}
 */
export function inLocale(locale, work) {
  const original = Date.prototype.toLocaleDateString;
  const spy = vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (_default, options) {
    return original.call(this, locale, options);
  });
  let answer;
  try {
    answer = work();
  } catch (error) {
    spy.mockRestore();
    throw error;
  }
  if (typeof answer?.then === "function") return answer.finally(() => spy.mockRestore());
  spy.mockRestore();
  return answer;
}
