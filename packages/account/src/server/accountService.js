import { resolveActorId, resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { passedOn, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";
import { likeLiteral } from "./likeLiteral.js";
import { AccountError } from "./accountError.js";
import { vaultEntry, vaultUnavailable } from "./vaultEntry.js";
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

/** The value a bot's posts are blanked of, by an item's kind (D-263): a login's password, a secret's value. */
const BLANKED = Object.freeze({ login: "password", secret: "value" });

/** A chat's or an item's id as the record of what chats were given keeps it, or null for one that can't be either. */
const idOf = (value) => (/^[1-9]\d{0,17}$/u.test(String(value ?? "")) ? String(value) : null);

/** The items a page of the Vault shows (Settings → Vault, Show more for the next), and the most read by their ids at once. */
const VAULT_PAGE = 50;

/** The Vault's filters beyond its table's own search fields: the page after an id, and the words searched for. */
export const VAULT_SEARCH = Object.freeze({
  before: Object.freeze({ type: "id", actualField: "id", filterOperator: "<" }),
  // The items after an id, for the upkeep that walks forward through them (vaultKeys.js reseal).
  idAfter: Object.freeze({ type: "id", actualField: "id", filterOperator: ">" }),
  // Items of any of these kinds (a bot's reply is kept clear of logins' and secrets' values, D-263).
  kinds: Object.freeze({ type: "array", actualField: "kind", filterOperator: "in" }),
  // Items whose hidden values were sealed before home keys (`v: 1`, D-264), which the upkeep seals again.
  sealedBefore: Object.freeze({
    type: "boolean",
    applyFilter(query, _input, { column }) {
      query.whereRaw("(?? -> 'secret' ->> 'v') = '1'", [column("data")]);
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
 */
export function createAccountService({ resources, env, copyRunners, vaultKeys }) {
  const { vaultItems, vaultGivenItems } = resources;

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
   * @returns {Promise<{ items: object[], next: string | null, counts?: { all: number, login: number, card: number, contact: number } }>}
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
    const field = BLANKED[record.kind];
    const saved = await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const locked = await vaultItems.lock(String(record.id), { ...txOptions, fields: ["kind", "data"] });
      // The value the chats given it saw stays blanked there (retire), when it changes or was changed meanwhile.
      const changed = field && (String(data[field] ?? "") !== String(kept[field] ?? "") || JSON.stringify(locked.data.secret) !== JSON.stringify(record.data.secret));
      if (changed) await retire(locked, txOptions);
      return vaultItems.patch(String(record.id), { label: entry.label, data: entry.data }, txOptions);
    });
    return { item: toItem(saved) };
  }

  async function addVaultItem(input, options) {
    mustManageVault(options?.context);
    const entry = vaultEntry(input, await keyFor(input.kind, input.data, options));
    const made = { kind: input.kind, label: entry.label, data: entry.data, madeBy: maker(options) };
    const record = await vaultItems.create(made, inHome(options));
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
        return { kind: input.kind, ...vaultEntry({ kind: input.kind, data: item?.data }, key), madeBy };
      } catch (error) {
        if (error instanceof AccountError && error.statusCode === 400) {
          throw new AccountError(400, `Row ${row}: ${error.message}`, { code: error.code, params: { row } });
        }
        throw error;
      }
    });
    const records = await vaultItems.createMany(entries, { ...inHome(options), returning: "records" });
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
   * An item out of the home's Vault, by one of its owners or admins (D-263); one that isn't there is already gone. The
   * value the chats given it saw stays blanked there (retire).
   */
  async function deleteVaultItem(itemId, options) {
    mustManageVault(options?.context);
    const id = String(itemId ?? "");
    if (!/^\d+$/u.test(id)) return { deleted: id };
    await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const locked = await vaultItems.lock(id, { ...txOptions, missing: "skip", fields: ["kind", "data"] });
      if (!locked) return;
      if (BLANKED[locked.kind]) await retire(locked, txOptions);
      await vaultItems.delete(id, { ...txOptions, missing: "skip" });
    });
    return { deleted: id };
  }

  /**
   * An item's value as it is now kept for every chat that was given it (D-263): the value it saw, sealed as the Vault
   * keeps it, joins the chat's retired values, and the chat no longer sees the item's current value until it's given
   * again. In the transaction that holds the item's row, so a login given meanwhile is given after the change.
   * @param {{ id: string, kind: string, data: Record<string, any> }} locked the item's row, locked
   * @param {object} txOptions
   */
  async function retire(locked, txOptions) {
    const was = { kind: locked.kind, secret: locked.data.secret };
    for await (const rows of vaultGivenItems.lockPages({ itemId: String(locked.id), seesCurrent: true }, { ...txOptions, fields: ["retired"] })) {
      const changes = rows.map((row) => ({ id: String(row.id), seesCurrent: false, retired: [...(row.retired || []), was] }));
      await vaultGivenItems.patchMany(changes, { ...txOptions, returning: "none" });
    }
  }

  /**
   * A chat was given an item's current value (D-263): its row says so, made the first time, so the chat's posts are
   * blanked of it from now on.
   */
  async function given(chatId, itemId, txOptions) {
    await vaultGivenItems.createMany([{ conversationId: chatId, itemId: String(itemId), seesCurrent: true }], {
      ...txOptions,
      onConflict: { keys: ["conversationId", "workspaceId", "itemId"], action: "merge", merge: ["seesCurrent"] },
      returning: "none"
    });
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
   * A saved login of the home, by its id, given to a chat (bots vaultLogins.js, filling it into the chat's computer):
   * the chat's posts are blanked of its password from now on (D-263). The row is read under a lock while the chat's
   * record is written, so a change at that moment comes before or after, never between; the value is opened after.
   * Null for an id that isn't one of the home's logins (any more).
   * @param {string} chatId
   * @param {string} itemId
   * @param {object} options
   * @returns {Promise<{ id: string, label: string, website: string, username: string, password: string } | null>}
   */
  async function giveLogin(chatId, itemId, options) {
    const chat = idOf(chatId);
    const id = idOf(itemId);
    if (!chat || !id) return null;
    const record = await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const locked = await vaultItems.lock(id, { ...txOptions, missing: "skip", fields: ["kind", "label", "data"] });
      if (locked?.kind !== "login") return null;
      await given(chat, id, txOptions);
      return locked;
    });
    if (!record) return null;
    const open = await vaultKeys.open(record.data.secret, options);
    return { id, label: record.label, website: record.data.website || "", username: record.data.username || "", password: String(open.password || "") };
  }

  /**
   * The values that must never show in what a bot posts in a chat (D-263): those of the items the chat was given, a
   * login's password or a secret's value, as they are now if the chat was given them since, and as they were before a
   * change or deletion if it saw them then. Only those are opened, however many items the Vault holds.
   * @param {string} chatId
   * @param {object} options
   * @returns {Promise<string[]>}
   */
  async function openSecrets(chatId, options) {
    const chat = idOf(chatId);
    if (!chat) return [];
    const rows = await vaultGivenItems.queryAll({ filters: { conversationId: chat }, fields: ["itemId", "seesCurrent", "retired"] }, inHome(options));
    const current = [];
    const sealed = [];
    for (const row of rows) {
      if (row.seesCurrent) current.push(String(row.itemId));
      sealed.push(...(row.retired || []));
    }
    if (current.length) {
      const records = await vaultItems.queryAll({ filters: { id: current, kinds: Object.keys(BLANKED) }, fields: ["kind", "data"] }, inHome(options));
      sealed.push(...records.map((record) => ({ kind: record.kind, secret: record.data.secret })));
    }
    const values = [];
    for (const { kind, secret } of sealed) {
      const open = await vaultKeys.open(secret, options);
      values.push(String(open[BLANKED[kind]] || ""));
    }
    return values;
  }

  /**
   * A login the person gave through the secure form, saved in the home's Vault for next time, as theirs (bots
   * vaultLogins.js): by one of the home's owners or admins (D-263), sealed here under the home's key (D-264). The form's
   * chat (`chatId`) was given it, since it was typed into that chat's page: its posts are blanked of it.
   * @param {{ website: string, username?: string, password: string, chatId?: string }} login
   * @param {object} options
   * @returns {Promise<{ id: string, label: string }>}
   */
  async function saveLogin({ website, username = "", password, chatId }, options) {
    mustManageVault(options?.context);
    const data = { website, username, password };
    const entry = vaultEntry({ kind: "login", data }, await keyFor("login", data, options));
    const chat = idOf(chatId);
    const id = await vaultItems.withTransaction(inHome(options), async (txOptions) => {
      const made = await vaultItems.create({ kind: "login", label: entry.label, data: entry.data, madeBy: maker(options) }, { ...txOptions, returning: "id" });
      if (chat) await given(chat, made, txOptions);
      return made;
    });
    return { id: String(id), label: entry.label };
  }

  return Object.freeze({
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
    giveLogin,
    openSecrets,
    saveLogin
  });
}
