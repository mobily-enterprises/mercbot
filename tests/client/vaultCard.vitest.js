import { reactive } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// A Vault card in a chat (D-263): the item it shows, read as it is now, with Show for everyone, Edit for the home's
// owners and admins and a line telling everyone else; an item gone since says so; a card asking for an item offers Add
// to owners and admins. Every card links to Settings → Vault. The cards shown together read their items together, in
// one GET /vault?ids= (the Vault's route, here a stand-in answering the home's items it holds and leaving the others
// out, as the server does); the card reads as it shows, so here as the server renders (its read is awaited in the
// render's prefetch). Adding an item a card asked for goes through the chat (chatsApi.settleVaultCard, a stand-in
// answering as the route does: the card settled and the item added).
const items = {
  "3": { id: "3", kind: "secret", label: "Office Wi-Fi", data: { name: "Office Wi-Fi" } },
  "5": { id: "5", kind: "login", label: "Shop", data: { website: "shop.example", username: "anna" } },
  "11": { id: "11", kind: "contact", label: "Home", data: { label: "Home", address: "4 Elm Street", city: "Perth" } }
};
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: () => {} }) }));
const chat = vi.hoisted(() => ({ settled: null, asked: [] }));
// The item dialog, a stand-in noting what it's opened as each time it's drawn: its kind and the item it changes (null
// for a new one).
const dialog = vi.hoisted(() => ({ drawn: [] }));
vi.mock("../../src/components/mercbot/MercbotVaultItemDialog.vue", () => ({
  default: {
    name: "MercbotVaultItemDialog",
    props: { modelValue: { type: String, default: "" }, item: { type: Object, default: null } },
    render() {
      dialog.drawn.push([this.modelValue, this.item?.id ?? null]);
      return null;
    }
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    settleVaultCard: async (...args) => {
      chat.asked.push(args);
      return chat.settled;
    }
  }
}));

const server = { asked: [], refusal: null };
const answer = (status, body) => ({ ok: status < 400, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) });
beforeEach(() => {
  server.asked = [];
  chat.asked = [];
  dialog.drawn = [];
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

const { default: MercbotVaultCard } = await import("../../src/components/mercbot/MercbotVaultCard.vue");
const { accountApi } = await import("../../src/components/mercbot/accountApi.js");

// The chat the shell provides its cards (shellChat.js), noting each card it's told was settled.
const shellChat = (replaced = []) => ({ mercbotChat: { replaceMessage: (chatId, message) => replaced.push([chatId, message]) } });
const card = (body, manages = false) => rendered(MercbotVaultCard, { chatId: "9", manages, message: { id: "41", kind: "vault_item", body } }, async (setup) => {
  await setup.load();
}, { provide: shellChat() });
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

  it("marks its Show with its item, where the keyboard's focus goes back when the shown values hide after a minute", async () => {
    const { html } = await card({ itemId: "3", kind: "secret", label: "Office Wi-Fi", status: "shown" });
    expect(/<button[^>]*data-vault-show="([^"]*)"[^>]*>/u.exec(html)?.[1]).toBe("3");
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

  it("names contact info by its address when it has no name, email or phone", async () => {
    const { text } = await card({ itemId: "11", kind: "contact", label: "Home", status: "shown" });
    expect(text).toContain("Home 4 Elm Street, Perth");
  });

  it("shows the item added from a card that asked for it, offering Add no more, and tells the chat the card is settled", async () => {
    const added = { id: "7", kind: "login", label: "Shop", data: { website: "shop.example", username: "anna" } };
    const settled = { id: "41", kind: "vault_item", body: { kind: "login", label: "Shop", site: "shop.example", status: "added", itemId: "7" } };
    chat.settled = { messages: [settled], item: added };
    const replaced = [];
    const body = { kind: "login", label: "Shop", site: "shop.example", status: "asking" };
    const { html, text } = await rendered(MercbotVaultCard, { chatId: "9", manages: true, message: { id: "41", kind: "vault_item", body } }, async (setup) => {
      setup.saved(await setup.addThroughChat("login", { website: "shop.example", username: "anna", password: "pw" }));
    }, { provide: shellChat(replaced) });
    expect(chat.asked).toEqual([["9", "41", { website: "shop.example", username: "anna", password: "pw" }]]);
    expect(pills(html)).toEqual(["Show", "Edit"]);
    expect(text).toContain("Shop shop.example · anna");
    expect(text).not.toContain("to add to the vault");
    expect(replaced).toEqual([["9", settled]]);
    expect(server.asked).toEqual([]);
  });

  it("keeps its Add dialog an Add while it's open, when the item is added elsewhere meanwhile", async () => {
    // Another tab adds it: the chat's copy of the card now names the item, while this person is still typing.
    const message = reactive({ id: "41", kind: "vault_item", body: { kind: "login", label: "Shop", site: "shop.example", status: "asking" } });
    await rendered(MercbotVaultCard, { chatId: "9", manages: true, message }, async (setup) => {
      setup.add();
      message.body = { ...message.body, status: "added", itemId: "5" };
      await setup.load();
    }, { provide: shellChat() });
    expect(dialog.drawn.at(-1)).toEqual(["login", null]);
  });

  it("opens Edit on the item shown", async () => {
    const { setup } = await rendered(MercbotVaultCard, { chatId: "9", manages: true, message: { id: "41", kind: "vault_item", body: { itemId: "5", kind: "login", label: "Shop", status: "shown" } } }, async (state) => {
      await state.load();
      state.edit();
    }, { provide: shellChat() });
    expect([setup.dialog, dialog.drawn.at(-1)]).toEqual(["login", ["login", "5"]]);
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

  it("read 50 ids at a time, the most the route answers, each card still getting its own item", async () => {
    const gone = Array.from({ length: 49 }, (_, at) => String(100 + at));
    const ids = ["3", ...gone, "11"];
    const answers = await Promise.all(ids.map((id) => accountApi.vaultItem(id)));
    expect(answers).toEqual([items["3"], ...gone.map(() => null), items["11"]]);
    expect(server.asked).toEqual([`/api/w/rossi/vault?ids=${["3", ...gone].join(",")}`, "/api/w/rossi/vault?ids=11"]);
  });
});
