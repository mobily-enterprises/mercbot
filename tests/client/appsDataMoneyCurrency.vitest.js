import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatMoney, useCurrencySource } from "@local/apps/shared";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// BotApp Center's Data tab and Activity show money in the home's currency, which the reads they show it from say: never
// in the currency of the last app opened, nor of another home (each test starts in pounds, as if one had just been
// open). The records and activity routes are stand-ins answering the currency the test sets.
const calls = vi.hoisted(() => ({ currency: null, route: null }));
vi.mock("vue-router", () => ({ useRoute: () => calls.route }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    tables: async () => ({ tables: [], people: [], canManage: true }),
    list: async () => ({ apps: [] }),
    records: async (key) => ({ table: { key, label: key, fields: [] }, records: [], total: 0, currency: calls.currency }),
    activity: async () => ({ events: [], currency: calls.currency })
  }
}));

const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");
const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");

afterEach(() => useCurrencySource(() => null));

/** `component` shown in a home whose currency is `currency`, after another home's app left pounds behind. */
async function shownIn(component, currency) {
  useCurrencySource(() => "GBP");
  calls.currency = currency;
  calls.route = reactive({ params: { table: "prices" } });
  const page = bareMount(component);
  // The Data tab's table asks for its first page as it's drawn (its options), which a bare mount doesn't draw.
  if (component === AppsTable) page.setup.load();
  await promiseSteps();
  return page;
}

describe("the Data tab", () => {
  it("shows a table's money in the home's currency, and bare in a home without one", async () => {
    const page = await shownIn(AppsTable, "EUR");
    expect(formatMoney(1250)).toBe("€12.50");
    page.unmount();
    const bare = await shownIn(AppsTable, null);
    expect(formatMoney(1250)).toBe("12.50");
    bare.unmount();
  });
});

describe("Activity", () => {
  it("shows the changes' money in the home's currency, and bare in a home without one", async () => {
    const list = await shownIn(AppsActivity, "EUR");
    expect(formatMoney(1250)).toBe("€12.50");
    list.unmount();
    const bare = await shownIn(AppsActivity, null);
    expect(formatMoney(1250)).toBe("12.50");
    bare.unmount();
  });
});
