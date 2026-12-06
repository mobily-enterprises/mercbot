import { passedOn } from "@jskit-ai/resource-runtime/server";
import { ACCOUNT_GONE, IntegrationsError } from "./accounts.js";

// What a person asked to be told of through an account's event stream (D-265), kept in connector_watches: an app's watch
// lives only on the connection that made it (a Vibe64 watch ends with its connection), and the server holding that
// connection may change at any time (D-15, D-19), so Mercbot keeps each watch here and whichever server holds the stream
// asks the app for it, again on every connection it opens. The bots' watch action adds one, its unwatch removes one, its
// list reads them; a watch made once goes when it reports, and one the app ends goes when it says so. Every change is
// told to the servers ("connector-watches" notices, keyed by the account), so the holder asks the app at once.

/** The notices topic a change of an account's watches goes out on, keyed by the account's id. */
export const WATCHES_CHANGED = "connector-watches";
// An app keeps a few dozen watches a connection (Vibe64 32): Mercbot keeps a few fewer an account.
const MOST = 30;
const INPUT_CHARS = 2000;

/**
 * The search entries connector_watches' owns entry adds: `accountIds`, the watches of any of these accounts.
 */
export const WATCH_FILTERS = Object.freeze({
  accountIds: { type: "array", actualField: "accountId", filterOperator: "in", items: { type: "id" } }
});

/** A watch as callers see it: its id, its account, and the app's watch input. */
const toWatch = (record) => ({ id: String(record.id), accountId: String(record.accountId), input: record.input });

/**
 * @param {object} dependencies
 * @param {object} dependencies.watches the connector_watches handle
 * @param {import("@local/notices/server/types").Notices} dependencies.notices
 * @param {(reason: string) => object} dependencies.systemContext the feature's
 * @param {Pick<import("./types.js").Accounts, "withLockedAccount">} dependencies.accounts whose row lock keeps an account's
 *   watches to MOST when several are asked for at once
 */
export function createConnectorWatches({ watches, notices, systemContext, accounts }) {
  const anyHome = (options = {}) => ({ ...passedOn(options), context: systemContext("apply and end what people asked an account's event stream to watch, in every home") });
  const told = (accountId) => notices.publish(WATCHES_CHANGED, String(accountId), {}).catch((error) =>
    console.warn(`Telling the servers of account ${accountId}'s changed watches failed; its stream applies them when it next opens: ${error?.message || error}`));

  /**
   * Keeps a watch of an account the call reaches (`account`, a scoped read's): the app's watch input as the bot gave it.
   * Answers the watch; 409 when the account keeps as many as it may. The count and the new row are taken under the
   * account's row lock, so of several asked for at once only those within MOST are kept.
   */
  async function add(account, input, options) {
    const given = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    if (JSON.stringify(given).length > INPUT_CHARS) {
      throw new IntegrationsError(400, `That watch says too much: what it watches may be at most ${INPUT_CHARS.toLocaleString("en")} characters.`, {
        code: "integrations_watch_too_long",
        params: { most: INPUT_CHARS }
      });
    }
    const made = await accounts.withLockedAccount(account, options, async (locked, txOptions) => {
      if (!locked) throw new IntegrationsError(404, ACCOUNT_GONE, { code: "integrations_account_not_found" });
      const [row] = await watches.aggregate({ measures: { kept: { count: "*" } }, filters: { accountId: account.id } }, passedOn(txOptions));
      if (Number(row?.kept) >= MOST) {
        throw new IntegrationsError(409, `That account already keeps ${MOST} watches: end one first.`, { code: "integrations_watches_full", params: { most: MOST } });
      }
      const [kept] = await watches.createMany([{ accountId: account.id, input: given }], { ...passedOn(txOptions), returning: "records" });
      return kept;
    });
    await told(account.id);
    return toWatch(made);
  }

  /** Ends one of an account's watches by its id; answers whether there was one. */
  async function remove(account, id, options) {
    if (!/^\d+$/u.test(String(id ?? ""))) return false;
    const gone = await watches.deleteWhere({ id: String(id), accountId: account.id }, { ...passedOn(options), returning: "count" });
    if (Number(gone) > 0) await told(account.id);
    return Number(gone) > 0;
  }

  /** An account's watches, oldest first. */
  async function list(account, options) {
    const found = await watches.queryAll({ filters: { accountId: account.id }, sort: ["id"], fields: ["accountId", "input"] }, passedOn(options));
    return found.map(toWatch);
  }

  /** The watches of the accounts whose streams a server holds, in every home, oldest first. */
  async function ofAccounts(accountIds, options) {
    if (!accountIds.length) return [];
    const found = await watches.queryAll({ filters: { accountIds: accountIds.map(String) }, sort: ["id"], fields: ["accountId", "input"] }, anyHome(options));
    return found.map(toWatch);
  }

  /** Ends a watch the app reported once, or ended itself, in whatever home it is. */
  async function end(id, options) {
    await watches.deleteWhere({ id: String(id) }, { ...anyHome(options), returning: "none" });
  }

  return Object.freeze({
    add,
    remove,
    list,
    ofAccounts,
    end
  });
}
