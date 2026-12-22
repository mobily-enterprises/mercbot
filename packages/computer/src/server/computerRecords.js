import { randomBytes } from "node:crypto";
import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";

// The computers' rows (D-15): which server runs each computer and its state (chat_computers), the servers and when
// each was last seen (mercbot_servers), the servers' shared secret (mercbot_settings), one-time screen tickets
// (chat_computer_tickets), who has control of each computer and what's signed in on it (D16), and its saved browser
// (chat_browser_state). A computer is its chat's (D-197), so its id is its chat's id. Computers run on no request and
// pass between servers, so every read and write here is in the computer feature's system context, by the computer's
// id; a computer's rows are created in its chat's home. The database's clock (now()) decides which servers are alive,
// as every server reads it.

const ALIVE_SECONDS = 45;
const SERVER_DAYS = 1;
const TICKET_SECONDS = 30;
// The most sign-ins a computer's panel lists: the newest.
const SIGN_INS_KEPT = 30;

/** The search entries the owns entries of chat_computers, mercbot_servers and chat_computer_tickets add. */
export const COMPUTER_FILTERS = Object.freeze({
  serverId: { type: "string", actualField: "server_id", filterOperator: "=" },
  awake: {
    type: "boolean",
    applyFilter(query, _value, { column }) {
      query.whereRaw("?? <> 'asleep'", [column("state")]);
    }
  }
});
export const SERVER_FILTERS = Object.freeze({
  seenWithinSeconds: {
    type: "integer",
    applyFilter(query, seconds, { column }) {
      query.whereRaw("?? > now() - make_interval(secs => ?)", [column("seenAt"), Number(seconds)]);
    }
  },
  unseenForSeconds: {
    type: "integer",
    applyFilter(query, seconds, { column }) {
      query.whereRaw("?? < now() - make_interval(secs => ?)", [column("seenAt"), Number(seconds)]);
    }
  }
});
export const TICKET_FILTERS = Object.freeze({
  expiredBy: { type: "dateTime", actualField: "expires_at", filterOperator: "<" }
});

// Nobody has control: the bot's own (D16).
const NO_CONTROL = Object.freeze({ controlledBy: null, controlledAt: null });
/** A computer row's control, `{ userId, since }`, or null. */
const controlOf = (row) => (row?.controlledBy == null
  ? null
  : { userId: String(row.controlledBy), since: new Date(row.controlledAt).toISOString() });
// Nobody turned it off: things may wake it by themselves.
const NOT_OFF = Object.freeze({ offBy: null, offAt: null });
/** Who turned the computer off from the app and when, `{ userId, at }`, or null. */
const offOf = (row) => (row?.offBy == null ? null : { userId: String(row.offBy), at: new Date(row.offAt).toISOString() });

/**
 * @param {object} dependencies
 * @param {Record<string, any>} dependencies.resources the computer feature's handles
 * @param {() => { context: object }} dependencies.system the computer feature's system context, as call options
 * @param {(computerId: string, options: object) => Promise<string | null>} dependencies.homeOf the computer's chat's home
 */
export function createComputerRecords({ resources, system, homeOf }) {
  const { chatComputers: computers, chatBrowserState: browsers, chatComputerTickets: tickets, mercbotServers, mercbotSettings } = resources;

  /** The secret every server signs its calls to another with, made once (D-15). */
  async function sharedSecret() {
    const record = await mercbotSettings.findOrCreate({ id: "internal_secret", value: randomBytes(32).toString("hex") }, system());
    return record.value;
  }

  /**
   * This server is alive at its address: seen now, by the database's clock. One update of its row, since every server
   * sends it every heartbeat whatever its work (D-15), and only for its first, which finds none, an insert.
   */
  async function seen(serverId, url) {
    const options = system();
    const changed = await mercbotServers.patch(serverId, { url, seenAt: mercbotServers.raw("now()") }, { ...options, missing: "skip", returning: "id" });
    if (changed === null) {
      await mercbotServers.createMany([{ id: serverId, url }], { ...options, onConflict: { keys: ["id"], action: "ignore" } });
    }
  }

  /** Servers not seen for a day are forgotten. */
  function forgetOldServers() {
    return mercbotServers.deleteWhere({ unseenForSeconds: SERVER_DAYS * 86400 }, system());
  }

  function forgetServer(serverId) {
    return mercbotServers.delete(String(serverId), { ...system(), missing: "skip" });
  }

  /** The home's computers that aren't asleep, on any server. */
  async function awakeInHome(workspaceId) {
    const awake = await computers.queryAll({ filters: { workspaceId: String(workspaceId), awake: true }, fields: ["id"] }, system());
    return awake.map((computer) => String(computer.id));
  }

  /** A server's computers after it restarted: all asleep, in every home, and nobody's in control of them any more. */
  async function putToSleep(serverId) {
    await computers.patchWhere({ serverId }, { state: "asleep", url: "", ...NO_CONTROL }, { ...system(), returning: "none" });
  }

  /**
   * The computer's row, locked (null when it has none), then changed by `work(current, txOptions)`.
   * It runs under retryLostInsertRace, so two first uses at once creating a missing row make it once.
   */
  function withComputer(computerId, work) {
    const options = system();
    const key = String(computerId);
    return retryLostInsertRace(options, () => computers.withTransaction(options, async (txOptions) => {
      const current = await computers.lock(key, { ...txOptions, missing: "skip", fields: ["serverId", "state", "controlledBy", "controlledAt"] });
      return work(current, txOptions, (changes) => computers.patch(key, changes, { ...txOptions, returning: "none" }));
    }));
  }

  async function createComputer(computerId, fields, txOptions) {
    const workspaceId = await homeOf(computerId, txOptions);
    if (!workspaceId) return false;
    const key = String(computerId);
    await computers.create({ id: key, workspaceId, ...fields }, { ...txOptions, returning: "none" });
    return true;
  }

  // Each computer's state writes still under way, so the next waits for them: the manager doesn't wait for a write, and
  // the first, creating the row, can lose that race to a later one, retry and land last, leaving an asleep computer
  // recorded as waking.
  const writing = new Map();

  /**
   * Only the server holding a computer records its state; one that lost it to another server
   * can't take it back. A computer's states are written one at a time, in the order they're asked for.
   * One that goes to sleep is nobody's to control any more: it's the bot's again when it wakes. One that starts (from
   * asleep, or "waking", as every start of the real desktops begins, computerStarts.js, whatever its row said before: a
   * server that went leaves it awake) is no longer turned off (markOff): only a person's Turn on or its bot's work starts
   * it then.
   */
  function recordState(computerId, serverId, { state, url, error }) {
    const key = String(computerId);
    const write = () => withComputer(key, async (current, txOptions, patch) => {
      if (!current) return createComputer(key, { serverId, state, url, error }, txOptions);
      if (current.serverId !== serverId) return false;
      const starts = state === "waking" || (current.state === "asleep" && state !== "asleep");
      await patch({ state, url, error, ...(state === "asleep" ? NO_CONTROL : {}), ...(starts ? NOT_OFF : {}) });
      return true;
    });
    const written = (writing.get(key) ?? Promise.resolve()).then(write);
    const settled = written.then(() => {}, () => {});
    writing.set(key, settled);
    void settled.then(() => {
      if (writing.get(key) === settled) writing.delete(key);
    });
    return written;
  }

  /** Whether the server was seen in the last 45 seconds, and its address. */
  async function liveServer(serverId, options = system()) {
    const [server] = await mercbotServers.queryAll(
      { filters: { id: String(serverId), seenWithinSeconds: ALIVE_SECONDS }, fields: ["url"] },
      options
    );
    return server ? { id: String(server.id), url: server.url } : null;
  }

  /**
   * The servers seen in the last 45 seconds, each with how many computers it holds that aren't asleep, for a
   * placement to choose from (D-85).
   * @returns {Promise<Array<{ id: string, awake: number }>>}
   */
  async function liveServers() {
    const servers = await mercbotServers.queryAll({ filters: { seenWithinSeconds: ALIVE_SECONDS }, fields: ["id"] }, system());
    const counts = await computers.aggregate({ measures: { awake: { count: "id" } }, groupBy: ["serverId"], filters: { awake: true } }, system());
    const awake = new Map(counts.map((row) => [String(row.serverId), Number(row.awake) || 0]));
    return servers.map((server) => ({ id: String(server.id), awake: awake.get(String(server.id)) ?? 0 }));
  }

  /**
   * Every server seen in the last day (D-15 removes older rows), with its address, when it was last seen, whether that
   * was in the last 45 seconds and how many computers it holds that aren't asleep (D-88).
   * @returns {Promise<import("./types.js").KnownServer[]>}
   */
  async function servers() {
    const [rows, live] = await Promise.all([mercbotServers.queryAll({ fields: ["url", "seenAt"] }, system()), liveServers()]);
    const awake = new Map(live.map((server) => [server.id, server.awake]));
    return rows.map((server) => ({
      id: String(server.id),
      url: server.url,
      seenAt: new Date(server.seenAt).toISOString(),
      alive: awake.has(String(server.id)),
      awake: awake.get(String(server.id)) ?? 0
    }));
  }

  /** Take the computer for the server given unless a live server already has it. */
  function claim(computerId, serverId) {
    return withComputer(String(computerId), async (current, txOptions, patch) => {
      if (!current) return createComputer(String(computerId), { serverId }, txOptions);
      if (current.serverId !== serverId && await liveServer(current.serverId, txOptions)) return false;
      await patch({ serverId });
      return true;
    });
  }

  /**
   * The computer's row, if the server holding it is alive: `{ serverId, serverUrl, state, url, error, control }`, with
   * `control` its controller's `{ userId, since }` or null.
   */
  async function owner(computerId) {
    return (await stateOf(computerId)).owner;
  }

  /**
   * One read of the computer's row: `owner` as owner() answers it, and `off`, who turned it off from the app and when
   * (`{ userId, at }`, markOff), or null, kept whether or not the server that ran it is alive.
   */
  async function stateOf(computerId) {
    const key = String(computerId);
    const fields = ["serverId", "state", "url", "error", "controlledBy", "controlledAt", "offBy", "offAt"];
    const found = await computers.get(key, { fields }, { ...system(), missing: "skip" });
    const server = found ? await liveServer(found.serverId) : null;
    const owner = server ? {
      serverId: found.serverId,
      serverUrl: server.url,
      state: found.state,
      url: found.url,
      error: found.error,
      control: controlOf(found)
    } : null;
    return { owner, off: offOf(found) };
  }

  /**
   * The computer marked turned off from the app by `userId`, now, or with null no longer: nothing wakes a computer
   * marked so by itself. One that has never run has no row and nothing to mark.
   */
  function markOff(computerId, userId) {
    const changes = userId == null ? NOT_OFF : { offBy: String(userId), offAt: new Date().toISOString() };
    return computers.patch(String(computerId), changes, { ...system(), missing: "skip", returning: "none" });
  }

  /** Who has control of the computer, `{ userId, since }`, or null; a computer that's asleep has none. */
  async function control(computerId) {
    const key = String(computerId);
    const found = await computers.get(key, { fields: ["controlledBy", "controlledAt"] }, { ...system(), missing: "skip" });
    return found ? controlOf(found) : null;
  }

  /**
   * Gives control of the computer to `userId`, or with null back to its bot (D16). Only a computer with a row can be
   * controlled: one that has been awake. Answers `{ before, control }`, each `{ userId, since }` or null, or null when
   * the computer has no row.
   */
  function giveControl(computerId, userId) {
    return withComputer(String(computerId), async (current, _txOptions, patch) => {
      if (!current) return null;
      const changes = userId == null ? NO_CONTROL : { controlledBy: String(userId), controlledAt: new Date().toISOString() };
      await patch(changes);
      return { before: controlOf(current), control: controlOf(changes) };
    });
  }

  /** What's signed in on the computer's browser, newest first: [{ label, kind, since }]. */
  async function signIns(computerId) {
    const key = String(computerId);
    const found = await browsers.get(key, { fields: ["signIns"] }, { ...system(), missing: "skip" });
    return Array.isArray(found?.signIns) ? found.signIns : [];
  }

  /**
   * A sign-in made on the computer: listed first, in place of one of the same kind and label, the newest SIGN_INS_KEPT
   * kept. It goes with the saved browser (a reset forgets both).
   */
  function noteSignIn(computerId, { label, kind }) {
    const key = String(computerId);
    const entry = { label: String(label).slice(0, 200), kind, since: new Date().toISOString() };
    const options = system();
    return retryLostInsertRace(options, () => browsers.withTransaction(options, async (txOptions) => {
      const before = await browsers.lock(key, { ...txOptions, missing: "skip", fields: ["signIns"] });
      const kept = Array.isArray(before?.signIns) ? before.signIns : [];
      const others = kept.filter((one) => one.kind !== entry.kind || one.label !== entry.label);
      const listed = [entry, ...others].slice(0, SIGN_INS_KEPT);
      if (before) {
        await browsers.patch(key, { signIns: listed }, { ...txOptions, returning: "none" });
        return listed;
      }
      const workspaceId = await homeOf(String(computerId), txOptions);
      if (!workspaceId) return [];
      await browsers.create({ id: key, workspaceId, signIns: listed }, { ...txOptions, returning: "none" });
      return listed;
    }));
  }

  /** A one-time ticket for the computer's screen, kept with its chat, valid for 30 seconds; expired ones go first. */
  async function issueTicket(computerId, ticket) {
    const workspaceId = await homeOf(String(computerId), system());
    if (!workspaceId) throw new Error("This computer's chat is gone.");
    await tickets.deleteWhere({ expiredBy: new Date().toISOString() }, system());
    const expiresAt = new Date(Date.now() + TICKET_SECONDS * 1000).toISOString();
    await tickets.create({ id: ticket, conversationId: String(computerId), workspaceId, expiresAt }, { ...system(), returning: "none" });
  }

  /** The computer a live ticket is for, or null. */
  async function ticketFor(ticket) {
    const found = await tickets.get(String(ticket || ""), { fields: ["conversationId", "expiresAt"] }, { ...system(), missing: "skip" });
    if (!found || new Date(found.expiresAt) <= new Date()) return null;
    return { ticket: String(found.id), computerId: String(found.conversationId) };
  }

  /** Uses a ticket up: true once, for whoever deleted it. */
  async function useTicket(ticket) {
    return (await tickets.delete(String(ticket), { ...system(), missing: "skip" })) != null;
  }

  /**
   * The computer's saved browser record, changed by `changes`, and the one it replaced:
   * `{ before, saved }`, or null when its chat is gone.
   * It answers the record it replaced, which an upsert cannot, so the row is read first and a
   * missing one created under retryLostInsertRace.
   */
  function saveBrowser(computerId, changes) {
    const options = system();
    const key = String(computerId);
    return retryLostInsertRace(options, () => browsers.withTransaction(options, async (txOptions) => {
      const before = await browsers.lock(key, { ...txOptions, missing: "skip", fields: ["profileFile"] });
      if (before) return { before, saved: await browsers.patch(key, changes, txOptions) };
      const workspaceId = await homeOf(String(computerId), txOptions);
      return workspaceId ? { before: null, saved: await browsers.create({ id: key, workspaceId, ...changes }, txOptions) } : null;
    }));
  }

  function savedBrowser(computerId) {
    const key = String(computerId);
    return browsers.get(key, {}, { ...system(), missing: "skip" });
  }

  /** Which of the chats given have a computer: one that has run, or a saved browser. Two reads for them all. */
  async function existing(chatIds) {
    const ids = [...new Set(chatIds.map(String))];
    if (!ids.length) return new Set();
    const query = { filters: { id: ids }, fields: ["id"] };
    const [ran, saved] = await Promise.all([computers.queryAll(query, system()), browsers.queryAll(query, system())]);
    return new Set([...ran, ...saved].map((row) => String(row.id)));
  }

  /** Reset: the computer's saved browser goes. */
  function forgetBrowser(computerId) {
    return browsers.delete(String(computerId), { ...system(), missing: "skip" });
  }

  return Object.freeze({
    sharedSecret,
    seen,
    forgetOldServers,
    forgetServer,
    awakeInHome,
    putToSleep,
    recordState,
    liveServer,
    liveServers,
    servers,
    claim,
    owner,
    stateOf,
    markOff,
    control,
    giveControl,
    signIns,
    noteSignIn,
    issueTicket,
    ticketFor,
    useTicket,
    saveBrowser,
    savedBrowser,
    forgetBrowser,
    existing
  });
}
