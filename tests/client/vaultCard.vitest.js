import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// A Vault card in a chat (D-263): the item it shows, read as it is now, with Show for everyone, Edit for the home's
// owners and admins and a line telling everyone else; an item gone since says so; a card asking for an item offers Add
// to owners and admins. Every card links to Settings → Vault. The cards shown together read their items together, in
// one GET /vault?ids= (the Vault's route, here a stand-in answering the home's items it holds and leaving the others
// out, as the server does); the card reads as it shows, so here as the server renders (its read is awaited in the
// render's prefetch).
const items = {
  "3": { id: "3", kind: "secret", label: "Office Wi-Fi", data: { name: "Office Wi-Fi" } },
  "5": { id: "5", kind: "login", label: "Shop", data: { website: "shop.example", username: "anna" } }
};
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: () => {} }) }));

const server = { asked: [], refusal: null };
const answer = (status, body) => ({ ok: status < 400, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) });
beforeEach(() => {
  server.asked = [];
  server.refusal = null;
  setCurrentHome("rossi");
  vi.stubGlobal("fetch", async (url) => {
    server.asked.push(String(url));
    const ids = /^\/api\/w\/rossi\/vault\?ids=([\d,]+)$/u.exec(String(url))?.[1];
    if (!ids) return answer(500, { error: "Not a read the card makes." });
    if (server.refusal) return answer(403, { error: server.refusal });
    return answer(200, { items: ids.split(",").filter((id) => items[id]).map((id) => items[id]) });
  });
});
afterEach(() => vi.unstubAllGlobals());

const { default: MercbotVaultCard } = await import("../../src/components/mercbot/MercbotVaultCard.vue");
const { accountApi } = await import("../../src/components/mercbot/accountApi.js");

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

  it("says an item the Vault's answer leaves out (deleted since) is no longer in the Vault", async () => {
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

  it("shows the server's words and Try again when the Vault's read is refused", async () => {
    server.refusal = "Only people in this home can see its Vault.";
    const { html, text } = await card({ itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" }, true);
    expect(text).toContain("Only people in this home can see its Vault.");
    expect(pills(html)).toEqual(["Try again"]);
  });
});

describe("the Vault cards shown together", () => {
  it("each get their own item, or none once it's gone, from one read", async () => {
    const answers = await Promise.all(["5", "8", "3", "5"].map((id) => accountApi.vaultItem(id)));
    expect(answers).toEqual([items["5"], null, items["3"], items["5"]]);
    expect(server.asked).toEqual(["/api/w/rossi/vault?ids=5,8,3"]);
  });
});
