// readable-check: allow no-transaction-reader - infrastructure: the data gate's own transactions, told apart by the Knex transaction AnyAPI joins (dataGate.js), so a record's files go only once the write that cleared or wrote them has ended
/**
 * The data gate's transactions and the record files that wait for them to end (D-130): a file a change in one cleared or
 * replaced goes from Database files once it commits, and a file written for it (attachFile) once it's undone, so no file
 * is removed that a record still holds, and none is left that no record holds. In a caller's transaction
 * (`ctx.options.trx`) that withTransaction opened further out, when that one ends; in one opened elsewhere, or in a
 * draft's practice copy, never (its records hold the live ones' files, D-71).
 * @param {object} dependencies
 * @param {(options: object, work: (txOptions: object) => Promise<any>) => Promise<any>} dependencies.open the
 *   audit_events handle's withTransaction, which AnyAPI joins as its Knex transaction
 * @param {(ctx: object, paths: string[]) => Promise<void>} dependencies.removeAll removes files from Database files,
 *   never refused (recordFiles.js)
 */
export function createFileEndings({ open, removeAll }) {
  // What each transaction withTransaction opened removes as it ends, by its Knex transaction.
  const endings = new WeakMap();

  /**
   * A write's transaction: the change, its audit entry and its notice commit together or not at all, then its files are
   * removed as it ends.
   * @param {object} ctx
   * @param {(txOptions: object) => Promise<any>} work
   */
  async function withTransaction(ctx, work) {
    if (ctx.options?.trx) return open(ctx.options, work);
    let ending = null;
    let result;
    try {
      result = await open(ctx.options, async (txOptions) => {
        // A deadlock's retry runs work again in a new transaction: the files the undone one wrote go first.
        if (ending) await removeAll(ctx, ending.written);
        ending = { cleared: [], written: [] };
        endings.set(txOptions.trx, ending);
        return work(txOptions);
      });
    } catch (error) {
      if (ending) await removeAll(ctx, ending.written);
      throw error;
    }
    // Committed: only what it cleared goes, never what it wrote, whatever removing them answers.
    if (ending) await removeAll(ctx, ending.cleared);
    return result;
  }

  /**
   * The files `txOptions`' transaction removes as it ends: `cleared` (no record holds them once it commits) and `written`
   * (none holds them if it's undone). Null in a draft's practice copy, and in a transaction withTransaction didn't open,
   * whose files stay.
   */
  const filesEnding = (ctx, txOptions) => (ctx.practice ? null : endings.get(txOptions?.trx) ?? null);

  return Object.freeze({
    withTransaction,
    filesEnding
  });
}
