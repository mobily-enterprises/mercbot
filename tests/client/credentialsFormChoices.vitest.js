import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { renderedWithPresses } from "./ssrPresses.js";

// An app's credentials form with a field of `choices` (D-290: whose key a key is): picked from radios, not typed; it
// starts on the first choice the person may pick, and a choice for the home's owners and admins only isn't offered to
// anyone else. CompAS's own plugin.json is the app; the route that saves is a stand-in noting what it was given.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const saved = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: { enterCredentials: async (accountId, values) => { saved.push([accountId, values]); return { id: accountId }; } }
}));
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");

const COMPAS = { id: "compas", ...JSON.parse(readFileSync(new URL("../../plugins/compas/plugin.json", import.meta.url), "utf8")) };
// The same app with the owners' choice listed first.
const HOME_FIRST = {
  ...COMPAS,
  credentials: { ...COMPAS.credentials, fields: COMPAS.credentials.fields.map((field) => (field.choices ? { ...field, choices: [...field.choices].reverse() } : field)) }
};

afterEach(() => { saved.length = 0; });

/** The radios' labels, in order, the form offers. */
const radios = async (managesHome) => (await renderedWithPresses(MercbotCredentialsForm, { plugin: COMPAS, account: { id: "4" }, managesHome })).drawn
  .filter((each) => each.name === "VRadio").map((radio) => radio.props.label);

/** The form for `plugin` with the key typed and Save pressed: what the route was given. */
async function savedWith(plugin, managesHome) {
  const form = bareMount(MercbotCredentialsForm, { plugin, account: { id: "4" }, managesHome });
  form.setup.values.key = "fake-compas-key";
  await form.setup.save();
  form.unmount();
  return saved.at(-1);
}

describe("a credentials field of choices", () => {
  it("offers someone who doesn't manage the home only their own key", async () => {
    expect(await radios(false)).toEqual(["My own key: it acts only as me"]);
  });

  it("offers the home's owners and admins the home's key too", async () => {
    expect(await radios(true)).toEqual(["My own key: it acts only as me", "The home's key: it acts as each person (owners and admins)"]);
  });

  it("starts on the first choice: saved as it is when not changed", async () => {
    expect(await savedWith(COMPAS, true)).toEqual(["4", { keyKind: "user", key: "fake-compas-key" }]);
  });

  it("starts on the first choice the person may pick, past an owners-only one", async () => {
    expect([await savedWith(HOME_FIRST, false), await savedWith(HOME_FIRST, true)]).toEqual([
      ["4", { keyKind: "user", key: "fake-compas-key" }],
      ["4", { keyKind: "home", key: "fake-compas-key" }]
    ]);
  });
});
