import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCurrencySource } from "@local/apps/shared";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { rendered } from "./ssrRendered.js";

// Money in the home's currency on an app's screens: a form's money field and the box that saves a money value show the
// currency's sign before the amount typed ("€"), and nothing while the home has none; BotApp Center's Look tab offers
// the currency beside the time zone, saved as it's chosen by the home's owners and admins. The look routes are
// stand-ins: what they answer is set per test, and what was sent is noted.
const server = vi.hoisted(() => ({ sent: [], refusal: null }));
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsLook" && globalThis.__ssrLook ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    theme: async () => ({ theme: {}, timeZone: "Europe/Rome", currency: "EUR", canManage: true }),
    setCurrency: async (currency) => {
      server.sent.push(["setCurrency", currency]);
      if (server.refusal) throw server.refusal;
      return { currency };
    }
  }
}));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");
const { default: AppSaveInput } = await import("../../src/components/apps/AppSaveInput.vue");
const { default: AppsLook } = await import("../../src/components/apps/AppsLook.vue");

afterEach(() => useCurrencySource(() => null));

const prices = { id: "t1", key: "prices", label: "Prices", fields: [{ key: "price", label: "Price", type: "money", options: {} }, { key: "count", label: "Count", type: "number", options: {} }] };
const screen = reactive({
  data: { item: { id: "5", price: 1250, count: 3 } },
  loading: new Set(),
  people: [],
  referenced: () => "item",
  queryTable: () => prices,
  tableNamed: () => prices,
  evaluate: (setting) => (typeof setting === "string" && setting.startsWith("=data.item.") ? screen.data.item[setting.slice(11)] : setting),
  reloadChanged: async () => {},
  run: async () => ({})
});
/** The prefixes a part's HTML shows before its fields' values. */
const prefixes = (html) => [...html.matchAll(/<span class="v-text-field__prefix__text">([^<]*)<\/span>/gu)].map(([, text]) => text);
const draw = async (component, props) => (await rendered(component, props, undefined, { provide: { [APP_SCREEN_KEY]: screen } })).html;
const PRICE_BOX = { type: "input", label: "Price", inputType: "money", value: "=data.item.price", onSave: [{ update: { record: "=data.item", set: { price: "=input.value" } } }] };

describe("a money field's sign", () => {
  it("shows the home's currency before a form's money field, and none before its number field", async () => {
    useCurrencySource(() => "EUR");
    expect(prefixes(await draw(AppForm, { node: { type: "form", record: "=data.item", fields: ["price", "count"] }, path: "content/0" }))).toEqual(["€"]);
  });

  it("shows it before the box that saves a money value, and none before a number box", async () => {
    useCurrencySource(() => "GBP");
    expect(prefixes(await draw(AppSaveInput, { node: PRICE_BOX, path: "content/0" }))).toEqual(["£"]);
    expect(prefixes(await draw(AppSaveInput, { node: { ...PRICE_BOX, label: "Count", inputType: "number", value: "=data.item.count" }, path: "content/0" }))).toEqual([]);
  });

  it("shows none while the home has no currency", async () => {
    expect(prefixes(await draw(AppForm, { node: { type: "form", record: "=data.item", fields: ["price"] }, path: "content/0" }))).toEqual([]);
    expect(prefixes(await draw(AppSaveInput, { node: PRICE_BOX, path: "content/0" }))).toEqual([]);
  });
});

/** The Look tab, its look read: what it said, and what was sent. */
async function lookTab(refusal = null) {
  Object.assign(server, { sent: [], refusal });
  const said = [];
  const tab = bareMount(AppsLook, { onNotify: (text, colour) => said.push([text, colour]) });
  await promiseSteps();
  return { tab, said };
}

describe("the Look tab's currency", () => {
  it("shows the home's currency beside its time zone, from every currency there is", async () => {
    const { tab } = await lookTab();
    expect([tab.setup.currency, tab.setup.CURRENCIES.length, tab.setup.CURRENCIES.find((choice) => choice.value === "EUR")?.title]).toEqual([
      "EUR",
      Intl.supportedValuesOf("currency").length,
      "Euro (EUR)"
    ]);
    tab.unmount();
  });

  it("saves the currency chosen, and says the home's money now shows in it", async () => {
    const { tab, said } = await lookTab();
    await tab.setup.chooseCurrency("AUD");
    await tab.setup.chooseCurrency("AUD");
    expect([server.sent, said, tab.setup.currency]).toEqual([
      [["setCurrency", "AUD"]],
      [["Saved. Money in this home's apps now shows in Australian Dollar (AUD).", undefined]],
      "AUD"
    ]);
    tab.unmount();
  });

  it("says the server's own words, in the error colour, when it refused the currency, and keeps the one it had", async () => {
    const { tab, said } = await lookTab(Object.assign(new Error("Only the home's owners and admins can choose the apps' currency."), { status: 403 }));
    await tab.setup.chooseCurrency("AUD");
    expect([said, tab.setup.currency]).toEqual([[["Only the home's owners and admins can choose the apps' currency.", "error"]], "EUR"]);
    tab.unmount();
  });
});
