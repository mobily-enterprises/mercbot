import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → Vault (D-17, D-263): the home's vault, which everyone in the home shares. Only its owners and admins
// change it, as the server allows (accountService.js mustManageVault), so only they have Change and Delete on its rows;
// everyone has Show on an item with hidden values (a login, a card, a secret), and contact info has none. The vault's
// route is a stand-in; the list is read as the page mounts, so here as the server renders (onMounted runs as
// onServerPrefetch for the vault alone).

vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "MercbotSettingsVault" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: {
    vault: async () => ({
      items: [
        { id: "1", kind: "login", label: "Bank", data: { username: "anna" }, madeBy: "1" },
        { id: "2", kind: "secret", label: "Wi-Fi", data: { name: "Wi-Fi" }, madeBy: "2" },
        { id: "3", kind: "contact", label: "Office", data: { fullName: "Front desk" }, madeBy: null }
      ]
    })
  }
}));
vi.mock("../../src/components/mercbot/MercbotVaultImport.vue", () => ({ default: { name: "MercbotVaultImport", render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotVaultPhoto.vue", () => ({ default: { name: "MercbotVaultPhoto", render: () => null } }));

const { default: MercbotSettingsVault } = await import("../../src/components/mercbot/MercbotSettingsVault.vue");
const { vaultName } = await import("../../src/components/mercbot/accountApi.js");

const vault = async (props) => (await rendered(MercbotSettingsVault, { homeName: "Rossi family", ...props })).html;
const buttons = (html, verb) => [...html.matchAll(new RegExp(`aria-label="${verb} ([^"]*)"`, "gu"))].map(([, label]) => label);

describe("the home's vault", () => {
  it("offers Change and Delete on every item to the home's owners and admins, and to nobody else", async () => {
    const managing = await vault({ manages: true });
    expect([buttons(managing, "Change"), buttons(managing, "Delete")]).toEqual([["Bank", "Wi-Fi", "Office"], ["Bank", "Wi-Fi", "Office"]]);
    const member = await vault({});
    expect([buttons(member, "Change"), buttons(member, "Delete")]).toEqual([[], []]);
  });

  it("offers Show to everyone, on the items with hidden values", async () => {
    expect(buttons(await vault({}), "Show")).toEqual(["Bank", "Wi-Fi"]);
  });

  it("marks each Show with its item, where the keyboard's focus goes back when the shown values hide after a minute", async () => {
    const html = await vault({});
    expect([...html.matchAll(/<button[^>]*data-vault-show="([^"]*)"[^>]*aria-label="Show ([^"]*)"|<button[^>]*aria-label="Show ([^"]*)"[^>]*data-vault-show="([^"]*)"/gu)]
      .map((match) => (match[1] ? [match[1], match[2]] : [match[4], match[3]]))).toEqual([["1", "Bank"], ["2", "Wi-Fi"]]);
  });

  it("tells a member who changes it", async () => {
    expect(await vault({})).toContain("Owners and admins change the Vault.");
    expect(await vault({ manages: true })).not.toContain("Owners and admins change the Vault.");
  });

  it("is named after the home", () => {
    expect(vaultName("Rossi family")).toBe("Rossi family's vault");
    expect(vaultName("")).toBe("the home's vault");
  });
});
