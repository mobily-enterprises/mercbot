import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Forms say what their Save saves, and each has a way out: the vault's four New item forms (Save login, Save card,
// Save secret, Save contact info, each beside Cancel) and an app's API credentials (Save credentials). The vault's routes are
// stand-ins; its dialog renders in place, as it does once open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/vaultList.js", async () => {
  const { ref } = await import("vue");
  return { useVaultList: () => ({ items: ref([]), counts: ref({}), tab: ref("all"), query: ref(""), loaded: ref(true), loadingMore: ref(false), problem: ref(""), searched: ref(""), hasMore: ref(false), load: () => {}, more: () => {}, added: () => {}, removed: () => {} }) };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotVaultPhoto.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotVaultImport.vue", () => none);
const { default: MercbotSettingsVault } = await import("../../src/components/mercbot/MercbotSettingsVault.vue");
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");

/** The vault's New item form for `kind`: its buttons' words at its foot. */
async function formButtons(kind) {
  const { html } = await rendered(MercbotSettingsVault, { homeName: "Rossi family" }, async (setup) => {
    // As New item's menu opens it (its watcher, which a server render doesn't run).
    setup.dialog = kind;
  });
  const foot = /<div class="mb-item__actions">([\s\S]*?)<\/div>/u.exec(html)?.[1] || "";
  return [...foot.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => inside.replace(/<[^>]*>/gu, "").trim());
}

describe("the vault's New item forms", () => {
  it("each say what Save saves, beside Cancel", async () => {
    expect(await formButtons("login")).toEqual(["Cancel", "Save login"]);
    expect(await formButtons("card")).toEqual(["Cancel", "Save card"]);
    expect(await formButtons("secret")).toEqual(["Cancel", "Save secret"]);
    expect(await formButtons("contact")).toEqual(["Cancel", "Save contact info"]);
  });
});

describe("an app's API credentials", () => {
  it("say Save credentials, beside Cancel", async () => {
    const plugin = { id: "sedna", name: "Sedna", credentials: { fields: [{ id: "key", label: "API key" }] } };
    const { html } = await rendered(MercbotCredentialsForm, { plugin, account: { id: "4" } });
    expect([...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => inside.replace(/<[^>]*>/gu, "").trim())).toEqual(["Save credentials", "Cancel"]);
  });
});
