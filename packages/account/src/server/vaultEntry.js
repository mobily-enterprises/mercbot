import { VAULT_FIELDS, cardDigits, vaultProblem, vaultText as text } from "../shared/vault.js";
import { AccountError } from "./accountError.js";
import { sealForHome as seal } from "./vaultCrypto.js";

// The Vault (D-17, D-263). Contact info is kept as plain fields. A login's password and notes, a secret's value
// and notes, and a card's number, code and billing address, are sealed with the vault key; only what's
// needed to recognise an item (website and username, card ending and expiry) is plain. What makes
// an item complete is in ../shared/vault.js, which the Vault's forms check too.

/**
 * The refusal while the server has no vault key: only contact info, which is kept plain, can be saved. It names every
 * kind it refuses, so someone adding a secret reads that secrets are among them.
 */
export const vaultUnavailable = () => new AccountError(503, "The Vault isn't set up to keep passwords, cards and secrets on this server. Contact info can still be saved; whoever runs this copy sets MERCBOT_VAULT_KEY.", {
  code: "account_vault_unavailable"
});

// vault_items.label's length.
const LABEL_LIMIT = 120;

/**
 * The card's brand, from its first digits.
 * @param {string} digits
 */
function cardBrand(digits) {
  if (/^4/u.test(digits)) return "Visa";
  if (/^(5[1-5]|2[2-7])/u.test(digits)) return "Mastercard";
  if (/^3[47]/u.test(digits)) return "Amex";
  return "Card";
}

/**
 * A Vault item as it is stored: its label and its data, with the secret parts sealed.
 * @param {{ kind?: string, data?: Record<string, unknown> }} input
 * @param {Buffer | null} key the home's own Vault key (D-264), which seals the hidden parts as `v: 2`
 */
export function vaultEntry(input, key) {
  const data = input.data || {};
  if (input.kind !== "contact" && !key) throw vaultUnavailable();
  const problem = vaultProblem(input.kind, data);
  if (problem) throw new AccountError(400, problem.message, { code: problem.code });
  if (input.kind === "contact") {
    const fields = Object.fromEntries(VAULT_FIELDS.contact.map((field) => [field, text(data[field])]));
    return { label: text(fields.label || fields.fullName, LABEL_LIMIT) || "Contact", data: fields };
  }
  if (input.kind === "login") {
    const website = text(data.website);
    return {
      label: text(website, LABEL_LIMIT),
      data: {
        website,
        username: text(data.username),
        secret: seal({ password: String(data.password).slice(0, 500), notes: text(data.notes, 2000) }, key)
      }
    };
  }
  if (input.kind === "secret") {
    const name = text(data.name);
    return {
      label: text(name, LABEL_LIMIT),
      data: { name, secret: seal({ value: String(data.value).slice(0, 4000), notes: text(data.notes, 2000) }, key) }
    };
  }
  const digits = cardDigits(data.number);
  const brand = cardBrand(digits);
  const last4 = digits.slice(-4);
  const nickname = text(data.nickname, 60);
  return {
    label: nickname || `${brand} •••• ${last4}`,
    data: {
      brand,
      last4,
      expiry: text(data.expiry, 5),
      name: text(data.name),
      nickname,
      secret: seal({
        number: digits,
        code: cardDigits(data.code).slice(0, 4),
        billing: text(data.billing, 500)
      }, key)
    }
  };
}
