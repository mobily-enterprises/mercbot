import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const VAULT_LIST_INPUT = z.object({
  kind: z.enum(["login", "card", "secret", "contact"]).optional().describe("Only items of this kind; every kind without it"),
  q: z.string().max(200).optional().describe("Words in an item's name or the details that identify it"),
  after: z.string().max(20).optional().describe("The next value of the page before, for the page after it")
});
const VAULT_CARD_INPUT = z.object({
  item: z.string().max(20).optional().describe("The id of an item vault_list gave, to show that item"),
  add: z.object({
    kind: z.enum(["login", "secret"]),
    label: z.string().min(1).max(120).describe("What the item is, e.g. Office Wi-Fi or example.com"),
    site: z.string().max(200).optional().describe("A login's website, e.g. example.com")
  }).optional().describe("An item the person should add, when the vault has none for it")
});

// What vault_card answers when asked to show an item in work another bot asked for: nobody there asked to see it.
const NOT_ASKED = "vault_card shows an item only in the person's own turn, when they ask to see it, and this is work another bot asked for. " +
  "Don't show it: if they need it, say they can ask you for it or open it in Settings → Vault.";

/**
 * What a bot is told when the home's Vault didn't give it what it asked: the account's own refusal as it says it (no
 * Vault on this server, its key keeper down), or, for anything else (its database not answering), that it couldn't be
 * read now, never the error's own words; that is logged.
 * @param {any} error
 */
export function vaultRefusal(error) {
  if (String(error?.code || "").startsWith("account_")) return { error: error.message };
  console.error("A bot's read of the home's Vault failed:", error);
  return { error: "The home's Vault couldn't be read just now. Say so, and try again in a moment." };
}

/**
 * An item as a bot may know it: what identifies it, never a password, a secret's value or a card's number (D-29,
 * D-263). Contact info shows only its label here.
 * @param {{ id: string, kind: string, label: string, data: Record<string, any> }} item
 */
function listed(item) {
  const data = item.data || {};
  const base = { id: item.id, kind: item.kind, label: item.label };
  if (item.kind === "login") return { ...base, website: data.website || "", username: data.username || "" };
  if (item.kind === "card") return { ...base, brand: data.brand || "", last4: data.last4 || "", expiry: data.expiry || "" };
  if (item.kind === "secret") return { ...base, name: data.name || "" };
  return base;
}

/**
 * The home's Vault for every bot of the home, in any chat (D8, D-263): a list of what's saved, and a card that shows
 * the person one item (or asks them to add one), where they see and change it. The bot never sees a hidden value.
 * @param {object} shared
 * @param {import("@local/account/server/types").Account} shared.account the home's Vault
 * @param {import("./types.js").CallOptions} shared.call the turn's call options: the Vault of its home
 * @param {object[]} shared.after the messages the reply adds after its text
 * @param {(text: string) => Promise<string>} [shared.withoutSecrets] the text with the Vault's values blanked (D-263), ""
 *   when they can't be read (botTurns.js withoutSecrets): a card asking for an item shows what the bot wrote to everyone
 * @param {boolean} [shared.viaBot] work another bot asked for (D-46): the person's own words aren't in it, so it shows no
 *   item, only asks for one the vault lacks
 */
export function buildVaultTools({ account, call, after, withoutSecrets = async (text) => text, viaBot = false }) {
  const tools = {};

  async function vaultList({ kind, q, after: mark }) {
    try {
      const page = await account.vault({ kind, q, after: mark }, call);
      return {
        items: page.items.map(listed),
        next: page.next,
        ...(page.counts ? { counts: page.counts } : {})
      };
    } catch (error) {
      return vaultRefusal(error);
    }
  }
  tools.vaultList = createTool(
    Object.freeze({
      id: "vault_list",
      description:
        "List what's saved in the home's vault: the names and details that identify each item (a login's website and username, a card's type and last four digits, a secret's name), never a password, secret or card number. Use vault_card to show one to the person.",
      inputSchema: VAULT_LIST_INPUT,
      execute: (input) => vaultList(input)
    })
  );

  /** One card per item in a reply: a later one for the same item takes the earlier one's place. */
  function post(body) {
    const same = (message) => message.kind === "vault_item" &&
      (body.itemId ? message.body.itemId === body.itemId : !message.body.itemId && message.body.label === body.label);
    after.splice(0, after.length, ...after.filter((message) => !same(message)));
    after.push({ kind: "vault_item", role: "bot", body });
  }

  async function vaultCard({ item, add }) {
    try {
      if (item) {
        if (viaBot) return { error: NOT_ASKED };
        const found = await account.vaultItem(item, call);
        if (!found) return { status: "not found", note: "There's no such item in the vault. Use vault_list to find it." };
        post({ itemId: found.id, kind: found.kind, label: found.label, status: "shown" });
        return { status: "card shown", note: "The person sees the item's card below; you never see its value. Say in one line what it's for." };
      }
      if (!add) return { error: "Give an item from vault_list, or add with the item the person should save." };
      // What the bot wrote is shown to everyone in the chat, so a Vault value in it is blanked, as in its reply; one line
      // each, read in one go.
      const line = (text) => String(text || "").replace(/\s+/gu, " ").trim();
      const shown = await withoutSecrets(`${line(add.label)}\n${line(add.site)}`);
      if (!shown) return { error: "The home's Vault didn't answer, so the card wasn't shown. Say so, and try again in a moment." };
      const [label, site] = shown.split("\n");
      post({ kind: add.kind, label, ...(site ? { site } : {}), status: "asking" });
      return {
        status: "card shown",
        note: "A card below lets the home's owners and admins add it; you never see what they type. Say in one line what to save, then carry on without it."
      };
    } catch (error) {
      return vaultRefusal(error);
    }
  }
  tools.vaultCard = createTool(
    Object.freeze({
      id: "vault_card",
      description:
        "Show the person one item of the home's vault on a card, when they ask to see it, where they can see its hidden values and the home's owners and admins can change it; or, with add, a card asking them to save a login or secret the vault doesn't have. You never see what's on it. Never ask for a password or secret in the chat.",
      inputSchema: VAULT_CARD_INPUT,
      execute: (input) => vaultCard(input)
    })
  );

  return tools;
}
