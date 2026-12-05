import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A Vault card in a chat (D-263): the item it shows, read as it is now, with Show for everyone, Edit for the home's
// owners and admins and a line telling everyone else; an item gone since says so; a card asking for an item offers Add
// to owners and admins. Every card links to Settings → Vault. The item's route is a stand-in; the card reads it as it
// shows, so here as the server renders (its read is awaited in the render's prefetch).
const items = vi.hoisted(() => ({
  "3": { id: "3", kind: "secret", label: "Office Wi-Fi", data: { name: "Office Wi-Fi" } }
}));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: () => {} }) }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: {
    vaultItem: async (id) => {
      if (items[id]) return { item: items[id] };
      throw Object.assign(new Error("That item isn't in the Vault any more."), { status: 404 });
    }
  }
}));

const { default: MercbotVaultCard } = await import("../../src/components/mercbot/MercbotVaultCard.vue");

const card = (body, manages = false) => rendered(MercbotVaultCard, { chatId: "9", manages, message: { id: "41", kind: "vault_item", body } }, async (setup) => {
  await setup.load();
});
const pills = (html) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => inside.replace(/<[^>]*>/gu, "").trim()).filter(Boolean);

describe("a Vault card", () => {
  it("shows its item with Show, and Edit only to the home's owners and admins", async () => {
    const member = await card({ itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" });
    expect(pills(member.html)).toEqual(["Show"]);
    expect(member.text).toContain("Only owners and admins can change this.");
    const managing = await card({ itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" }, true);
    expect(pills(managing.html)).toEqual(["Show", "Edit"]);
    expect(managing.text).not.toContain("Only owners and admins");
  });

  it("says an item deleted since is no longer in the Vault", async () => {
    const { html, text } = await card({ itemId: "8", kind: "login", label: "Old site", status: "shown" }, true);
    expect(text).toContain("No longer in the Vault.");
    expect(pills(html)).toEqual([]);
  });

  it("offers Add on a card asking for an item, to owners and admins only", async () => {
    const body = { kind: "login", label: "Shop", site: "shop.example", status: "asking" };
    expect(pills((await card(body, true)).html)).toEqual(["Add"]);
    const member = await card(body);
    expect(pills(member.html)).toEqual([]);
    expect(member.text).toContain("Only owners and admins can add it to the Vault.");
    expect(member.text).not.toContain("change this");
  });

  it("links to Settings → Vault in one line", async () => {
    expect((await card({ itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" })).text).toContain("All items: Settings → Vault");
  });
});
