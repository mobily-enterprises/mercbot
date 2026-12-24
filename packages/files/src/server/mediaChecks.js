import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { MEDIA_BLOCKED, SNIFF_BYTES, sniffMedia } from "@local/account/media-check";
import { earliest, startWakeLoop } from "@local/notices/server/wakeLoop";
import { FilesError } from "./fileStore.js";

// A copy built on Mercbot may check every picture and video before it's kept or sent (`mercbot.media-check`, D-90).
// Most are checked on their way in (an upload, a picture a bot makes, a profile picture). The screenshots a bot's reply
// shows people, and the files a bot's turn saves, may be many, so those are checked afterwards instead, within
// minutes: each waits in media_checks, where every server takes a batch in turn (D-15), and stays visible meanwhile. A
// blocked one is removed; one that can't be checked now stays waiting, and is tried again later, further each time,
// so none is ever left unchecked. A screenshot nobody is shown is never queued. A file a bot saved that is removed is
// told in its chat, in one of Mercbot's lines naming it and why, so its people don't look for it in vain. Without a
// checker nothing is queued, and nothing here runs. A copy whose own review later judges a file it allowed removes it (`remove`).

// The notice a server sends once it queued checks: every server's sweep looks when the first of them falls due (D-222).
const QUEUED = "media-checks";
// The most rows one server takes in one sweep, and checks a few at a time.
const BATCH = 25;
const AT_ONCE = 3;
// How long a taken row is this server's: a server that stops while checking leaves it to another after this.
const LEASE_SECONDS = 300;
// A check that couldn't be made is tried again after a minute, then twice as long each time, up to half an hour.
const FIRST_RETRY_SECONDS = 60;
const LAST_RETRY_SECONDS = 30 * 60;
// A screenshot is queued once the reply that shows it is over, and taken no sooner than this after.
const SCREENSHOT_WAIT_SECONDS = 30;
// A file is checked whole, in memory; a picture or video bigger than this can't be, so it isn't kept.
const CHECK_LIMIT = 100 * 1024 * 1024;
const SCREENSHOT_NAME = /^\d+-[0-9a-f]{16}\.jpg$/u;
const FIELDS = Object.freeze(["id", "workspaceId", "origin", "place", "path", "chatBotId", "userId", "conversationId", "attempts"]);
const GONE = new Set(["files_file_gone", "files_path_outside"]);
// The origins whose file is kept in a files place, which `remove` takes it from; a screenshot is a computer's.
const IN_A_PLACE = new Set(["upload", "saved_file"]);

/** The search entries media_checks' owns entry adds: rows that may be taken now, on the database's clock. */
export const MEDIA_CHECK_FILTERS = Object.freeze({
  due: {
    type: "boolean",
    applyFilter(query, due, { column }) {
      if (due) query.whereRaw("?? <= now()", [column("checkAfter")]);
    }
  }
});

/** How many seconds a row waits before its `attempts`-th try again. */
export function retryAfter(attempts) {
  return Math.min(LAST_RETRY_SECONDS, FIRST_RETRY_SECONDS * 2 ** Math.max(0, attempts - 1));
}

/** A file's first bytes, which say what it is, from it opened (`handle`). */
async function headOf(handle) {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(SNIFF_BYTES), 0, SNIFF_BYTES, 0);
  return buffer.subarray(0, bytesRead);
}

/** What bytesUpTo answers for a file that grew past the most it reads. */
const GREW = Symbol("grew");

/**
 * A file's bytes, from it opened (`handle`), or GREW when it's over `most` bytes: never more than one byte past it is
 * read, so a file a bot's command keeps growing after its size was told is never read whole into memory.
 */
async function bytesUpTo(handle, most) {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(most + 1), 0, most + 1, 0);
  return bytesRead > most ? GREW : buffer.subarray(0, bytesRead);
}

const missing = (error) => error?.code === "ENOENT" || error?.code === "ELOOP" || GONE.has(error?.code);

/** What `work` answers, or null when its file isn't there. */
const unlessGone = (work) => work.catch((error) => {
  if (missing(error)) return null;
  throw error;
});

/**
 * A computer's screenshot opened: never through a link at its name, never waiting on a pipe, and a file, else it's as
 * gone. Answers `{ handle, stat }`; the caller closes `handle`.
 */
async function openScreenshot(real) {
  const handle = await fs.open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const stat = await handle.stat();
  if (stat.isFile()) return { handle, stat };
  await handle.close();
  throw Object.assign(new Error("not a file"), { code: "ENOENT" });
}

/**
 * The files feature's media checks (`files.media`): a copy's checker (`check`, `checkText`, from @local/account's
 * guard, which never throws) and the queue of what's checked afterwards.
 * @param {object} dependencies
 * @param {import("./types.js").MediaGuard} dependencies.guard the copy's checker, or none (createMediaGuard(null))
 * @param {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} dependencies.mediaChecks the media_checks handle
 * @param {(reason: string) => object} dependencies.systemContext the files feature's system scope
 * @param {import("./types.js").FileStore} dependencies.store
 * @param {{ messages: { appendLines: Function }, chats: { peopleOf: Function } }} dependencies.records
 *   mercbot.bots.records: the line a removed saved file leaves in its chat, and that chat's people
 * @param {{ publishMany: Function }} dependencies.notices mercbot.notices: the chat's open pages hear of the line
 */
export function createMediaChecks({ guard, mediaChecks, systemContext, store, records, notices }) {
  const everyHome = () => ({ context: systemContext("check the pictures and videos waiting for a copy's check, in every home") });
  const inHome = (homeId) => ({ context: systemContext("queue a home's pictures and videos for a copy's check").forWorkspace(String(homeId)) });
  const secondsFromNow = (seconds) => mediaChecks.raw("now() + make_interval(secs => ?)", [Number(seconds)]);
  let sweeper = null;
  let stopHearing = null;

  async function queue(homeId, rows) {
    if (!guard.on || !homeId || !rows.length) return;
    await mediaChecks.createMany(rows, { ...inHome(homeId), returning: "none" });
    if (!notices) return;
    await notices.publish(QUEUED, "all", {})
      .catch((error) => console.warn("Telling the servers of queued media checks failed; their next look finds them.", error?.message));
  }

  /**
   * A screenshot a reply shows people (its name in the computer's folder, computers.js storeScreenshot), queued once the
   * reply's turn is over (botTools.js close), after it was written, and taken about SCREENSHOT_WAIT_SECONDS later (by
   * this server's clock: a new row's time can't be the database's). A computer is its chat's (D-197), so its row names
   * the chat.
   * @param {{ computerId: string, name: string, workspaceId: string | null, userId?: string | null }} screenshot
   */
  function screenshotLater({ computerId, name, workspaceId, userId = null }) {
    return queue(workspaceId, [{
      origin: "screenshot",
      path: name,
      conversationId: String(computerId),
      userId,
      checkAfter: new Date(Date.now() + SCREENSHOT_WAIT_SECONDS * 1000).toISOString()
    }]);
  }

  /**
   * Whether a saved file (as store.existingFiles found it) may be a picture or video: it is by its first bytes, or they
   * can't be read now.
   */
  async function mayBeMedia(place, { file, error }) {
    try {
      if (error) throw error;
      // Read as opened and checked (store.openFound), never by a path a bot's command could swap meanwhile.
      const { handle } = await store.openFound(place, file);
      try {
        return Boolean(sniffMedia(await headOf(handle)));
      } finally {
        await handle.close();
      }
    } catch (failure) {
      return !missing(failure);
    }
  }

  /**
   * The files a bot's turn saved, by their paths in its place (fileStore.js): the pictures and videos among them are
   * queued. Where the home keeps its files is asked once for them all (store.existingFiles); when that can't be told
   * now, every one may be a picture or video.
   * @param {{ place: object, paths: Iterable<string>, workspaceId: string, userId?: string | null, chatBotId?: string | null }} saved
   */
  async function filesLater({ place, paths, workspaceId, userId = null, chatBotId = null }) {
    if (!guard.on) return;
    const unique = [...new Set(paths)];
    if (!unique.length) return;
    const found = await store.existingFiles(place, unique).catch((error) => unique.map((path) => ({ path, error })));
    const rows = [];
    const conversationId = place?.chatId ?? null;
    for (const one of found) {
      if (await mayBeMedia(place, one)) rows.push({ origin: "saved_file", place, path: one.path, userId, chatBotId, conversationId });
    }
    await queue(workspaceId, rows);
  }

  /** Takes up to BATCH rows whose time has come, for this server, for LEASE_SECONDS. */
  function claim() {
    return mediaChecks.withTransaction(everyHome(), async (txOptions) => {
      const rows = await mediaChecks.claim({ filters: { due: true }, sort: ["checkAfter", "id"], take: BATCH }, { ...txOptions, fields: [...FIELDS] });
      if (rows.length) {
        await mediaChecks.patchWhere({ id: rows.map((row) => String(row.id)) }, { checkAfter: secondsFromNow(LEASE_SECONDS) }, {
          ...txOptions,
          returning: "none"
        });
      }
      return rows;
    });
  }

  /**
   * A row's file: how it's opened (`open`, answering `{ handle, stat }`, never through a link or a pipe swapped in since
   * it was found) and removed, or null when it's gone. It throws when it can't be told now.
   */
  async function fileOf(row) {
    if (row.origin === "screenshot") {
      if (!SCREENSHOT_NAME.test(row.path)) return null;
      // Without the volume a screenshot is neither there nor gone: it waits.
      if (!(await store.available())) throw new Error("the files volume isn't available on this server");
      const computer = String(row.conversationId);
      // Taken on another server, it's fetched from the files bucket first (D-91).
      const real = (await store.computerFile(computer, `screenshots/${row.path}`))
        ?? path.join(store.computersRoot, computer, "screenshots", row.path);
      async function remove() {
        await fs.rm(real, { force: true });
        await store.settleComputer(computer);
      }
      return { open: () => openScreenshot(real), remove };
    }
    const found = await store.existingFile(row.place, row.path).catch((error) => {
      if (missing(error)) return null;
      throw error;
    });
    if (!found) return null;
    // Removing writes, so it waits while the home's files are being moved (D-80); a blocked file goes from a private
    // chat's wider folders too, which its bot only reads (widened, D13). Through its folder opened and checked
    // (store.remove), never a path a link swapped in since leads elsewhere.
    async function remove() {
      await store.remove(store.widened(row.place), row.path, { folder: false });
      await store.settle(row.workspaceId);
    }
    return { open: () => store.openFound(row.place, found), remove };
  }

  /**
   * The rows whose check can't be made now wait again, further each time: one statement for the rows that wait as long,
   * so a sweep's statements never grow with its batch (retryAfter has a handful of waits).
   */
  async function waitAgain(rows) {
    const byWait = new Map();
    for (const row of rows) {
      const seconds = retryAfter(Number(row.attempts || 0) + 1);
      byWait.set(seconds, [...(byWait.get(seconds) ?? []), String(row.id)]);
    }
    for (const [seconds, ids] of byWait) {
      await mediaChecks.patchWhere(
        { id: ids },
        { attempts: mediaChecks.raw("?? + 1", [mediaChecks.column("attempts")]), checkAfter: secondsFromNow(seconds) },
        { ...everyHome(), returning: "none" }
      );
    }
  }

  const where = (row) => `${row.origin === "screenshot" ? "screenshot" : "file"} ${row.path} (home ${row.workspaceId})`;

  /**
   * The chats whose saved files a sweep removed hear of it: one line each (`why` in plain words), written a home at a
   * time in one statement, and their people's open pages told in one more. A failure only warns: the file is gone
   * either way, and the line is a courtesy.
   * @param {Array<{ row: object, why: string }>} removed
   */
  async function tellRemoved(removed) {
    const told = removed.filter(({ row }) => row.origin === "saved_file" && row.conversationId != null);
    if (!told.length) return;
    const byHome = new Map();
    for (const { row, why } of told) {
      const line = { chatId: String(row.conversationId), kind: "event", body: { text: `Removed ${path.posix.basename(row.path)}, which a bot saved here. ${why}` } };
      byHome.set(String(row.workspaceId), [...(byHome.get(String(row.workspaceId)) ?? []), line]);
    }
    for (const [homeId, lines] of byHome) {
      try {
        const options = { context: systemContext("tell a chat's people that a file a bot saved there was removed by a check").forWorkspace(homeId) };
        await records.messages.appendLines(lines, options);
        const people = await records.chats.peopleOf([...new Set(lines.map((line) => line.chatId))], options);
        await notices.publishMany("bots", [...people].map(([chatId, list]) => ({ keys: list.map((person) => person.user_id), event: { type: "messages", chatId } })));
      } catch (error) {
        console.warn(`Telling home ${homeId}'s chats of the files a check removed failed: ${String(error?.message || error).split("\n")[0]}`);
      }
    }
  }

  /**
   * One row: checked, or its file gone, answering true; or false when it can't be checked now, so it waits again. A
   * file removed is added to `removed`, with why in the words its chat reads.
   */
  async function checkRow(row, removed) {
    const file = await fileOf(row);
    const opened = file ? await unlessGone(file.open()) : null;
    if (!opened) return true;
    try {
      return await checkOpened(row, file, opened, removed);
    } finally {
      await opened.handle.close();
    }
  }

  /** checkRow's check of a row's file, as opened (`handle`, its `stat` as opened). */
  async function checkOpened(row, file, { handle, stat }, removed) {
    const { size } = stat;
    if (size > CHECK_LIMIT) {
      const head = await headOf(handle);
      if (sniffMedia(head)) {
        await file.remove();
        removed.push({ row, why: `At ${Math.round(size / 1048576)} MB it's too big to check.` });
        console.warn(`A ${where(row)} was removed: at ${Math.round(size / 1048576)} MB it's too big to check.`);
      }
      return true;
    }
    const bytes = await bytesUpTo(handle, Math.min(size, CHECK_LIMIT));
    // Grown past its size since it was told: it waits, and is looked at afresh on the next sweep.
    if (bytes === GREW) return false;
    if (!bytes || !sniffMedia(bytes)) return true;
    const answer = await guard.check({
      bytes,
      origin: row.origin,
      workspaceId: row.workspaceId,
      userId: row.userId,
      botId: row.place?.botId ?? null,
      // A screenshot's computer, its chat (screenshotFile), or a saved file's chat.
      conversationId: row.conversationId,
      // A saved file's place; a screenshot's row has none.
      place: row.place ?? null,
      path: row.path,
      ip: null
    });
    if (answer.verdict === "unavailable") return false;
    if (answer.verdict === "block") {
      await file.remove();
      removed.push({ row, why: answer.notice || MEDIA_BLOCKED });
      console.info(`A ${where(row)} was removed: its check blocked it${answer.ref ? ` (${answer.ref})` : ""}.`);
    }
    return true;
  }

  /**
   * A computer's screenshot, by its name and its computer (its chat's id), as a check gave them: refused unless the
   * name is one a computer gives a screenshot (storeScreenshot) and the computer an id. Answers its path here, or null
   * when it's gone.
   */
  async function screenshotFile(computerId, name) {
    if (!SCREENSHOT_NAME.test(String(name)) || !/^\d+$/u.test(String(computerId ?? ""))) {
      throw new FilesError(400, "That's not a computer's screenshot.", { code: "media_screenshot_invalid" });
    }
    const computer = String(computerId);
    return { computer, real: await store.computerFile(computer, `screenshots/${name}`) };
  }

  /**
   * Removes a file a check allowed, when a copy's own review judges it later (D-90). `item` is as that check gave it:
   * `{ origin, place, path, conversationId, workspaceId }`. An upload's or a saved file's is removed from its place,
   * writing, so it waits while the home's files are moved (D-80), and the home's files are settled; a screenshot's
   * (`path` its name, `conversationId` its computer) from its computer's folder, which is then settled. It answers
   * "removed", or "gone" when the file isn't there any more; and "not_kept_here", doing nothing, for any other origin,
   * whose item names no place (a Vault photo is never kept, a picture a bot makes is checked before it's kept, and a
   * profile picture is JSKIT's, removed through its users service). A path outside its place, a place in another home
   * than the item's or a name that isn't a screenshot's is refused (a FilesError, 400).
   * @param {{ origin: string, place?: object | null, path: string, conversationId?: string | null,
   *   workspaceId?: string | null }} item
   * @returns {Promise<"removed" | "gone" | "not_kept_here">}
   */
  async function remove({ origin, place = null, path: virtualPath, conversationId = null, workspaceId = null }) {
    if (origin === "screenshot") {
      const { computer, real } = await screenshotFile(conversationId, virtualPath);
      if (!real) return "gone";
      await fs.rm(real, { force: true });
      await store.settleComputer(computer);
      return "removed";
    }
    if (!IN_A_PLACE.has(origin)) return "not_kept_here";
    const otherHome = workspaceId !== null && workspaceId !== undefined && String(workspaceId) !== String(place?.homeId);
    if (!place || typeof place !== "object" || !place.homeId || otherHome) {
      throw new FilesError(400, "That file's place isn't one of its home's.", { code: "media_place_invalid" });
    }
    // Through its folder opened and checked (store.remove), never a path a link swapped in since leads elsewhere.
    const removed = await store.remove(store.widened(place), String(virtualPath ?? ""), { folder: false }).then(() => true, (error) => {
      if (error?.code === "ENOENT" || error?.code === "files_file_gone") return false;
      throw error;
    });
    if (!removed) return "gone";
    await store.settle(place.homeId);
    return "removed";
  }

  /**
   * One sweep: a batch of the rows whose time has come, AT_ONCE at a time; then the rows done go, in one statement, and
   * those that couldn't be checked wait again. Answers how many it took.
   */
  async function sweep() {
    if (!guard.on) return 0;
    const rows = await claim();
    const done = [];
    const waiting = [];
    const removed = [];
    for (let start = 0; start < rows.length; start += AT_ONCE) {
      const group = rows.slice(start, start + AT_ONCE);
      const finished = await Promise.all(group.map((row) => checkRow(row, removed).catch((error) => {
        console.warn(`Checking a ${where(row)} failed; it's tried again later: ${String(error?.message || error).split("\n")[0]}`);
        return false;
      })));
      for (const [index, row] of group.entries()) {
        if (finished[index]) done.push(String(row.id));
        else waiting.push(row);
      }
    }
    if (done.length) await mediaChecks.deleteWhere({ id: done }, { ...everyHome(), returning: "none" });
    await tellRemoved(removed);
    // A row its server can't make wait again is taken again once its lease runs out.
    await waitAgain(waiting).catch((error) => console.warn("Media checks that couldn't be made now wait for their lease instead:", error?.message));
    return rows.length;
  }

  /** When the first waiting row may be taken, by the database's clock (a lease's end included), or null with none. */
  async function nextDue() {
    const [{ first = null } = {}] = await mediaChecks.aggregate({ measures: { first: { min: "checkAfter" } } }, everyHome());
    return earliest(first);
  }

  /**
   * Every server sweeps, one sweep at a time; without a checker, never (D-222). It reads when the first row may be
   * taken and sweeps only then, else sleeps until it, at most a minute; a server that queues rows tells every server,
   * which looks again. A sweep that took a whole batch looks again at once.
   */
  function startSweeping() {
    if (!guard.on || sweeper) return;
    sweeper = startWakeLoop({
      look: async () => {
        const due = await nextDue();
        if (!due || due.getTime() > Date.now()) return due;
        return (await sweep()) === BATCH ? Date.now() : nextDue();
      },
      failed: (error) => console.warn("Sweeping the media checks failed; the next sweep tries again.", error?.message)
    });
    stopHearing = notices?.subscribe(QUEUED, "all", () => sweeper?.wake()) ?? null;
  }

  /**
   * Stops sweeping here; rows this server took go to another once their lease runs out. Answers once the look in
   * progress, if any, has ended, so a server shutting down closes its database after it (D-19).
   */
  async function stop() {
    stopHearing?.();
    stopHearing = null;
    const stopping = sweeper?.stop();
    sweeper = null;
    await stopping;
  }

  return Object.freeze({
    on: guard.on,
    check: guard.check,
    checkText: guard.checkText,
    screenshotLater,
    filesLater,
    remove,
    sweep,
    startSweeping,
    stop
  });
}
