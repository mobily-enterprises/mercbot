import { resolveActorId, resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { passedOn, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { likeLiteral } from "./likeLiteral.js";
import { AccountError } from "./accountError.js";
import { blankedValue, vaultEntry, vaultUnavailable } from "./vaultEntry.js";
import { blankerOf, fingerprintOf } from "./vaultFingerprints.js";
import { readContactPhoto } from "./vaultPhoto.js";
import { VAULT_FIELDS, VAULT_IMPORT_LIMIT, vaultProblem } from "../shared/vault.js";
import { managesHome } from "./managesHome.js";

/**
 * Refuses a person who isn't one of the home's owners and admins (D-263): they change the Vault, everyone in the home
 * sees and uses it. Checked before anything else, so a member learns nothing from what an item would have needed.
 * @param {object | null | undefined} context the call's context, or the request: what carries the person's permissions
 */
export function mustManageVault(context) {
  if (!managesHome(context)) {
    throw new AccountError(403, "Only the home's owners and admins can change the Vault.", { code: "account_vault_manage_forbidden" });
  }
}

/** What a Vault item's sealed secret holds, by kind, as Show reveals it (D-263). Contact info has nothing sealed. */
const REVEALED = Object.freeze({
  login: ["password", "notes"],
  secret: ["value", "notes"],
  card: ["number", "code", "billing"]
});

/** The answer for an item that isn't in the home's Vault (any more). */
export const vaultItemMissing = () => new AccountError(404, "That item isn't in the Vault any more.", { code: "account_vault_item_missing" });

/** The kinds whose values a bot's posts are blanked of (D-263): a login's password, a secret's value (blankedValue). */
const BLANKED_KINDS = Object.freeze(["login", "secret"]);

/** The seal an item's fingerprint is made from (`fingerprintedIv`, D-263): its sealed value's iv, for a kind blanked. */
const sealOf = (kind, data) => (BLANKED_KINDS.includes(kind) ? String(data?.secret?.iv ?? "") || null : null);

/** The items a page of the Vault shows (Settings → Vault, Show more for the next), and the most read by their ids at once. */
const VAULT_PAGE = 50;

/** The Vault's filters beyond its table's own search fields: the page after an id, and the words searched for. */
export const VAULT_SEARCH = Object.freeze({
  before: Object.freeze({ type: "id", actualField: "id", filterOperator: "<" }),
  // The items after an id, for the upkeep that walks forward through them (vaultKeys.js reseal).
  idAfter: Object.freeze({ type: "id", actualField: "id", filterOperator: ">" }),
  // Items whose hidden values were sealed before home keys (`v: 1`, D-264), which the upkeep seals again.
  sealedBefore: Object.freeze({
    type: "boolean",
    applyFilter(query, _input, { column }) {
      query.whereRaw("(?? -> 'secret' ->> 'v') = '1'", [column("data")]);
    }
  }),
  // The logins and secrets whose value has no fingerprint yet (D-263): their sealed value isn't the one their
  // fingerprint was made from. As ix_vault_items_unfingerprinted holds them, empty once each is done.
  unfingerprinted: Object.freeze({
    type: "boolean",
    applyFilter(query, _input, { column }) {
      query.whereRaw("?? in ('login', 'secret') and ?? is distinct from (?? -> 'secret' ->> 'iv')", [
        column("kind"), column("fingerprintedIv"), column("data")
      ]);
    }
  }),
  // The items whose label or one of their plain fields holds the words, in any case: every field of `data` but the sealed
  // `secret` (vaultEntry.js).
  matching: Object.freeze({
    type: "string",
    applyFilter(query, input, { column }) {
      const pattern = `%${likeLiteral(input)}%`;
      // The fields' values as one JSON list's text, so a field's name never matches.
      query.whereRaw("(?? ilike ? or jsonb_path_query_array(?? - 'secret', '$.*')::text ilike ?)", [
        column("label"), pattern, column("data"), pattern
      ]);
    }
  })
});

/**
 * A Vault record as the Vault page shows it, without its sealed secret, with who added it (null once their account
 * went).
 * @param {Record<string, any>} record
 */
function toItem(record) {
  const { secret: _secret, ...plain } = record.data || {};
  return {
    id: String(record.id),
    kind: record.kind,
    label: record.label,
    data: plain,
    madeBy: record.madeBy == null ? null : String(record.madeBy),
    createdAt: new Date(record.createdAt).toISOString()
  };
}

/**
 * The account menu's services (D-16, D-17, D-61): who runs this copy and the home's Vault (D8: used in any chat of the
 * home, as the person who asked; anyone in the home adds to it). What work uses is recorded
 * through the meter (meter.js, usage.js), and what a home has spent is spending.js's. Every method takes the call's
 * options last.
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources this feature's handles
 * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} dependencies.env
 * @param {{ runsThisCopy: (userId: string, options: object) => Promise<boolean> } | null} dependencies.copyRunners who runs
 *   this copy (`mercbot.copy-runners`): its one person (@local/single-user) or a copy built on Mercbot's own, or null
 * @param {ReturnType<typeof import("./vaultKeys.js").createVaultKeys>} dependencies.vaultKeys the homes' Vault keys
 *   (D-264), the ones AccountFeature keeps up
 * @param {import("./types.js").SealedValues | null} [dependencies.sealed] every other secret this copy seals, with the
 *   columns that hold them (sealedValues.js), which the account hands the packages that seal
 */
export function createAccountService({ resources, env, copyRunners, vaultKeys, sealed = null }) {
  const { vaultItems, vaultFingerprints } = resources;

  /**
   * The home's key for sealing an item of `kind` (D-264): none for contact info, which is kept plain. Without any key
   * keeper the Vault's 503 comes first, then what the item lacks, and only a complete item makes the home's key.
   */
  async function keyFor(kind, data, options) {
    if (kind === "contact") return null;
    if (!vaultKeys.inUse && Object.hasOwn(VAULT_FIELDS, kind)) throw vaultUnavailable();
    const problem = vaultProblem(kind, data || {});
    if (problem) throw new AccountError(400, problem.message, { code: problem.code });
    return vaultKeys.homeKey(options);
  }

  /**
   * The options for the home's Vault (D8): a request in the home, or a job in it acting for a person (a bot's turn, as
   * the person who asked). Never without a home, which would be no home's Vault.
   */
  function inHome(options) {
    if (!resolveWorkspaceScopeValue(options?.context)) throw new Error("account: the Vault is a home's: the call needs its home.");
    return passedOn(options);
  }

  /** Who adds an item: the signed-in person, or the person a bot's turn works for. */
  function maker(options) {
    const person = resolveActorId(options?.context) ?? resolveAuditActorId(options?.context);
    if (!person) throw new Error("account: an item goes in the Vault as someone: a signed-in person or a job acting for one.");
    return String(person);
  }

  /**
   * What the home keeps of an item's value so a bot's posts are blanked of it (D-263, vaultFingerprints.js), from its
   * value in the clear, or null for a kind not blanked or a value too short to be.
   * @param {string} kind
   * @param {Record<string, unknown>} data the item's data in the clear
   * @param {object} options
   */
  async function printOf(kind, data, options) {
    const value = blankedValue(kind, data);
    return value === null ? null : fingerprintOf(value, await vaultKeys.fingerprinter(options));
  }

  /**
   * An item's value now fingerprinted as `print` (D-263), in the transaction that holds the item's row: the fingerprint
   * its value had is retired, never deleted, so the old value, which a chat may hold or its site still take, stays
   * blanked for as long as the home; a value that didn't change keeps its own.
   * @param {string} itemId
   * @param {{ length: number, tag: number, fingerprint: string } | null} print
   * @param {object} txOptions
   */
  async function keepFingerprint(itemId, print, txOptions) {
    // One current fingerprint an item at most (ux_vault_fingerprints_current).
    const [current] = await vaultFingerprints.queryAll({ filters: { itemId, retiredAt: null }, fields: ["fingerprint"] }, txOptions);
    if (current && current.fingerprint === print?.fingerprint) return;
    if (current) await vaultFingerprints.patch(String(current.id), { retiredAt: new Date().toISOString() }, txOptions);
    if (print) await vaultFingerprints.create({ itemId, ...print }, { ...txOptions, returning: "id" });
  }

  /**
   * Whether a person runs this copy, and so may do what only its runners may (a website in a folder on its computer,
   * D-84): whom `mercbot.copy-runners` names, Mercbot's one person (D-81, @local/single-user) or a copy built on
   * Mercbot's own runners; without it, nobody.
   * @param {string | number | null} userId
   * @param {object} options
   */
  async function runsThisCopy(userId, options) {
    if (!userId || !copyRunners) return false;
    return copyRunners.runsThisCopy(String(userId), options);
  }

  /**
   * A page of the home's Vault, newest first: `VAULT_PAGE` items of one kind (`kind`; all of them without it) whose
   * label or plain fields hold `q`, after the item `after` (the page before's `next`, its last item's id; null after the
   * last page). The first page also counts each tab's items, whatever is searched: one read grouped by kind.
   * @param {{ kind?: string, q?: string, after?: string }} params
   * @param {object} options
   * @returns {Promise<{ items: object[], next: string | null, counts?: { all: number, login: number, card: number, secret: number, contact: number } }>}
   */
  async function vault({ kind = "", q = "", after = "" } = {}, options) {
    const tab = String(kind || "all");
    if (tab !== "all" && !Object.hasOwn(VAULT_FIELDS, tab)) {
      const problem = vaultProblem(tab);
      throw new AccountError(400, problem.message, { code: problem.code });
    }
    const mark = String(after || "");
    if (mark && !/^\d+$/u.test(mark)) {
      throw new AccountError(400, "That page of the vault isn't there. Open the Vault again.", { code: "account_vault_page_invalid" });
    }
    const words = String(q || "").trim().slice(0, 200);
    const filters = { ...(tab === "all" ? {} : { kind: tab }), ...(words ? { matching: words } : {}), ...(mark ? { before: mark } : {}) };
    const { records, page } = await vaultItems.query({ filters, sort: ["-id"], page: { size: VAULT_PAGE } }, inHome(options));
    const answer = { items: records.map(toItem), next: page.hasMore && records.length ? String(records.at(-1).id) : null };
    if (mark) return answer;
    const groups = await vaultItems.aggregate({ measures: { items: { count: "*" } }, groupBy: ["kind"] }, inHome(options));
    const counts = { all: 0, login: 0, card: 0, secret: 0, contact: 0 };
    for (const group of groups) {
      if (Object.hasOwn(counts, group.kind)) counts[group.kind] = Number(group.items);
      counts.all += Number(group.items);
    }
    return { ...answer, counts };
  }

  /** An item's record in the home, or null for an id that isn't one of the home's items. */
  async function recordIn(itemId, options) {
    const id = String(itemId ?? "");
    return /^\d+$/u.test(id) ? vaultItems.get(id, {}, { ...inHome(options), missing: "skip" }) : null;
  }

  /** One item of the home's Vault as the Vault shows it (a chat's Vault card, D-263), or null. */
  async function vaultItem(itemId, options) {
    const found = await recordIn(itemId, options);
    return found ? toItem(found) : null;
  }

  /**
   * Several items of the home's Vault as the Vault shows them, by their ids (a chat's Vault cards, D-263, one read for a
   * page of cards): `ids` as the address gives them, item numbers separated by commas, at most VAULT_PAGE. Answers
   * `{ items }` newest first, only the home's: an id that isn't one of its items (gone, or another home's) is left out,
   * as the single read answers 404 for it. One statement however many ids.
   * @param {unknown} ids
   * @param {object} options
   */
  async function vaultItemsById(ids, options) {
    const listed = String(ids ?? "").split(",").map((id) => id.trim());
    if (!listed.length || listed.some((id) => !/^[1-9]\d{0,17}$/u.test(id))) {
      throw new AccountError(400, "Name the Vault items by their numbers, separated by commas.", { code: "account_vault_ids_invalid" });
    }
    const wanted = [...new Set(listed)];
    if (wanted.length > VAULT_PAGE) {
      throw new AccountError(400, `Ask for at most ${VAULT_PAGE} Vault items at a time.`, { code: "account_vault_ids_too_many", params: { most: VAULT_PAGE } });
    }
    const records = await vaultItems.queryAll({ filters: { id: wanted }, sort: ["-id"] }, inHome(options));
    return { items: records.map(toItem) };
  }

  /** An item's record in the home, or the 404 that says it's gone. */
  async function recordOf(itemId, options) {
    const found = await recordIn(itemId, options);
    if (!found) throw vaultItemMissing();
    return found;
  }

  /**
   * An item's hidden values, for anyone in the home to see (Show, D-263): a login's password and notes, a secret's
   * value and notes, a card's number, security code and billing address. Contact info has none.
   */
  async function revealVaultItem(itemId, options) {
    const record = await recordOf(itemId, options);
    const fields = REVEALED[record.kind];
    if (!fields) throw new AccountError(400, "Nothing in this item is hidden.", { code: "account_vault_nothing_hidden" });
    const open = await vaultKeys.open(record.data.secret, options);
    return { id: String(record.id), kind: record.kind, values: Object.fromEntries(fields.map((field) => [field, String(open[field] ?? "")])) };
  }

  /**
   * An item changed in place by the home's owners and admins (D-263). Its kind stays; a hidden field left empty keeps
   * its saved value, and the result is checked and sealed as a new item is (vaultEntry.js).
   */
  async function updateVaultItem(itemId, input, options) {
    mustManageVault(options?.context);
    const record = await recordOf(itemId, options);
    const given = input?.data && typeof input.data === "object" ? input.data : {};
    const kept = REVEALED[record.kind] ? await vaultKeys.open(record.data.secret, options) : {};
    const data = { ...record.data, ...kept, secret: undefined };
    for (const [field, value] of Object.entries(given)) {
      const hidden = REVEALED[record.kind]?.includes(field);
      if (!hidden || String(value ?? "").trim()) data[field] = value;
    }
    const entry = vaultEntry({ kind: record.kind, data }, await keyFor(record.kind, data, options));
    const print = await printOf(record.kind, data, options);
    // Under the item's lock, so two changes at once each retire the fingerprint before theirs (keepFingerprint).
    const saved = await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      await vaultItems.lock(String(record.id), { ...txOptions, fields: ["kind"] });
      if (BLANKED_KINDS.includes(record.kind)) await keepFingerprint(String(record.id), print, txOptions);
      const change = { label: entry.label, data: entry.data, fingerprintedIv: sealOf(record.kind, entry.data) };
      return vaultItems.patch(String(record.id), change, txOptions);
    });
    return { item: toItem(saved) };
  }

  async function addVaultItem(input, options) {
    mustManageVault(options?.context);
    const entry = vaultEntry(input, await keyFor(input.kind, input.data, options));
    const print = await printOf(input.kind, input.data, options);
    const made = {
      kind: input.kind, label: entry.label, data: entry.data, madeBy: maker(options), fingerprintedIv: sealOf(input.kind, entry.data)
    };
    const record = await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const created = await vaultItems.create(made, txOptions);
      if (print) await keepFingerprint(String(created.id), print, txOptions);
      return created;
    });
    return { item: toItem(record) };
  }

  /**
   * Items from a CSV file the person chose (Import from a CSV file), all of one kind: every one is
   * checked and sealed like an item added by hand, and either all are saved or none. Each names its
   * row in the file, so a refusal says which row to fix.
   * @param {{ kind?: string, items?: Array<{ row?: number, data?: Record<string, unknown> }> }} input
   * @param {object} options
   */
  async function importVaultItems(input, options) {
    mustManageVault(options?.context);
    // A kind the Vault doesn't keep is the whole import's mistake, never a row's, and makes the home no key.
    if (!Object.hasOwn(VAULT_FIELDS, input.kind)) {
      const problem = vaultProblem(input.kind);
      throw new AccountError(400, problem.message, { code: problem.code });
    }
    const rows = Array.isArray(input.items) ? input.items : [];
    if (!rows.length || rows.length > VAULT_IMPORT_LIMIT) {
      throw new AccountError(400, `Send from 1 to ${VAULT_IMPORT_LIMIT} items at a time.`, {
        code: "account_vault_import_size",
        params: { most: VAULT_IMPORT_LIMIT }
      });
    }
    const madeBy = maker(options);
    const key = input.kind === "contact" ? null : vaultKeys.inUse ? await vaultKeys.homeKey(options) : null;
    const entries = rows.map((item, index) => {
      const row = Number.isSafeInteger(item?.row) ? item.row : index + 1;
      try {
        const entry = vaultEntry({ kind: input.kind, data: item?.data }, key);
        return { kind: input.kind, ...entry, madeBy, fingerprintedIv: sealOf(input.kind, entry.data) };
      } catch (error) {
        if (error instanceof AccountError && error.statusCode === 400) {
          throw new AccountError(400, `Row ${row}: ${error.message}`, { code: error.code, params: { row } });
        }
        throw error;
      }
    });
    const keyed = BLANKED_KINDS.includes(input.kind) ? await vaultKeys.fingerprinter(options) : null;
    const prints = keyed ? rows.map((item) => fingerprintOf(blankedValue(input.kind, item?.data), keyed)) : [];
    const records = await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const created = await vaultItems.createMany(entries, { ...txOptions, returning: "records" });
      // Each item's fingerprint, by its place in the file: the items are made in the file's order.
      const kept = created.flatMap((record, index) => (prints[index] ? [{ itemId: String(record.id), ...prints[index] }] : []));
      if (kept.length) await vaultFingerprints.createMany(kept, { ...txOptions, returning: "none" });
      return created;
    });
    return { items: records.map(toItem) };
  }

  /**
   * Contact details read from a photo (Scan with camera, Upload a photo), for the person to check
   * before saving; nothing is kept.
   * @param {{ data: Buffer, type: string }} photo
   */
  async function readVaultPhoto(photo) {
    return readContactPhoto(env, photo);
  }

  /**
   * An item out of the home's Vault, by one of its owners or admins (D-263); one that isn't there is already gone. Its
   * value's fingerprint is retired, never deleted: a deleted login's password may still work at its site, and a chat
   * may hold it, so it stays blanked for as long as the home.
   */
  async function deleteVaultItem(itemId, options) {
    mustManageVault(options?.context);
    const id = String(itemId ?? "");
    if (!/^\d+$/u.test(id)) return { deleted: id };
    await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      await vaultItems.delete(id, { ...txOptions, missing: "skip" });
      await vaultFingerprints.patchWhere({ itemId: id, retiredAt: null }, { retiredAt: new Date().toISOString() }, { ...txOptions, returning: "count" });
    });
    return { deleted: id };
  }

  /**
   * The home's saved logins whose name or details hold `site` (a domain), newest first, each with its password opened,
   * for filling into a chat's computer (bots vaultLogins.js, which picks the one for the site): the bot itself never sees
   * them.
   * @param {string} site
   * @param {object} options
   * @returns {Promise<Array<{ id: string, label: string, website: string, username: string, password: string }>>}
   */
  async function openLogins(site, options) {
    const words = String(site || "").trim().slice(0, 200);
    if (!words) return [];
    const filters = { kind: "login", matching: words };
    const records = await vaultItems.queryAll({ filters, sort: ["-id"], fields: ["label", "data"] }, inHome(options));
    const logins = [];
    for (const record of records) {
      const open = await vaultKeys.open(record.data.secret, options);
      logins.push({ id: String(record.id), label: record.label, website: record.data.website || "", username: record.data.username || "", password: String(open.password || "") });
    }
    return logins;
  }

  /**
   * The home's logins and secrets whose value has no fingerprint yet (`left`: saved before fingerprints, or changed by
   * the release before), each opened once and fingerprinted, so the next blanking opens nothing (D-263). A value is
   * opened, and the keeper asked, before any row is locked; an item whose sealed value changed meanwhile is left to
   * whoever changed it, which fingerprinted it. Answers the fingerprints of every value opened, for the blanking at hand.
   * @param {Array<{ id: string, kind: string, data: Record<string, any> }>} left
   * @param {ReturnType<typeof import("./vaultFingerprints.js").fingerprintsUnder>} keyed
   * @param {object} options
   */
  async function fingerprintLeft(left, keyed, options) {
    const made = new Map();
    for (const record of left) {
      const open = await vaultKeys.open(record.data.secret, options);
      made.set(String(record.id), { seal: sealOf(record.kind, record.data), print: fingerprintOf(blankedValue(record.kind, open), keyed) });
    }
    await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const locked = await vaultItems.lockMany([...made.keys()], { ...txOptions, missing: "skip", fields: ["kind", "data"] });
      for (const row of locked) {
        const { seal, print } = made.get(String(row.id));
        if (sealOf(row.kind, row.data) !== seal) continue;
        await keepFingerprint(String(row.id), print, txOptions);
        await vaultItems.patch(String(row.id), { fingerprintedIv: seal }, { ...txOptions, returning: "none" });
      }
    });
    return [...made.values()].flatMap(({ print }) => (print ? [print] : []));
  }

  /**
   * What blanks a bot's posts of the home's Vault (D-263): every login's password and secret's value, and every value
   * one had before it was changed or its item deleted, found by fingerprint (vaultFingerprints.js) without opening any
   * of them. Two reads, whatever the Vault holds: the home's fingerprints, and its items with none yet (normally none;
   * those are opened once, fingerprintLeft). The home's key is asked for only when there's something to blank.
   * @param {object} options
   * @returns {Promise<(text: string) => string>}
   */
  async function vaultBlanker(options) {
    const [prints, left] = await Promise.all([
      vaultFingerprints.queryAll({ fields: ["length", "tag", "fingerprint"] }, inHome(options)),
      vaultItems.queryAll({ filters: { unfingerprinted: true }, fields: ["kind", "data"] }, inHome(options))
    ]);
    if (!prints.length && !left.length) return (text) => text;
    const keyed = await vaultKeys.fingerprinter(options);
    const caught = left.length ? await fingerprintLeft(left, keyed, options) : [];
    return blankerOf([...prints, ...caught], keyed);
  }

  /**
   * A login the person gave through the secure form, saved in the home's Vault for next time, as theirs (bots
   * vaultLogins.js): by one of the home's owners or admins (D-263), sealed here under the home's key (D-264), and
   * fingerprinted, so every bot's posts in the home are blanked of it.
   * @param {{ website: string, username?: string, password: string }} login
   * @param {object} options
   * @returns {Promise<{ id: string, label: string }>}
   */
  async function saveLogin({ website, username = "", password }, options) {
    mustManageVault(options?.context);
    const data = { website, username, password };
    const entry = vaultEntry({ kind: "login", data }, await keyFor("login", data, options));
    const print = await printOf("login", data, options);
    const made = { kind: "login", label: entry.label, data: entry.data, madeBy: maker(options), fingerprintedIv: sealOf("login", entry.data) };
    const id = await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const created = await vaultItems.create(made, { ...txOptions, returning: "id" });
      if (print) await keepFingerprint(String(created), print, txOptions);
      return created;
    });
    return { id: String(id), label: entry.label };
  }

  return Object.freeze({
    // Every other secret this copy seals (sealedValues.js), for the packages that seal one; null where none was given.
    sealed,
    runsThisCopy,
    vault,
    vaultItem,
    vaultItemsById,
    revealVaultItem,
    addVaultItem,
    updateVaultItem,
    importVaultItems,
    readVaultPhoto,
    deleteVaultItem,
    openLogins,
    vaultBlanker,
    saveLogin
  });
}
