import { accountApi } from "./accountApi.js";

/**
 * A Vault item saved in the home's Vault (D-263): a new one added, or `item` changed in place; answers the saved item.
 * The item dialog's way of saving unless it's given another (MercbotVaultItemDialog.vue).
 * @param {string} kind
 * @param {Record<string, unknown>} data
 * @param {{ id: string } | null} [item]
 */
export async function saveVaultItem(kind, data, item = null) {
  return item ? (await accountApi.updateVaultItem(item.id, data)).item : (await accountApi.addVaultItem({ kind, data })).item;
}
