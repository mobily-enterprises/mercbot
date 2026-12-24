import { randomUUID, timingSafeEqual } from "node:crypto";
import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { publishGate } from "@local/account/publish-check";
import { workGate } from "@local/account/work-check";
import { WebhookError } from "./appWebhooks.js";
import { CALENDAR_PROVIDERS, createCalendarSync, everyRow, linkedWhere } from "./calendarSync.js";
import { CONTACT_PROVIDERS, createContactsSync } from "./contactsSync.js";
import { layerAsk, layerRecords } from "./layerAccess.js";
import { LAYER_TURN_SECONDS } from "./platformTables.js";

// The layers' schedule (D-254): the platform, not an app, keeps each home's linked calendars and address books current.
// Each linked one has a row (layer_links) with its home, who linked it and its next turn, every 15 minutes; the apps'
// background loop (on the one server that claims shared work) takes the rows whose turn has come, a few a look, each
// claimed with SKIP LOCKED and its next turn set before it is worked, then brings it up to date as the person who linked
// it, with no app's job. Google's and Outlook's notices come to an address of the platform's own, one a calendar
// (/api/hooks/layers/<home>.<calendar>.<seal>), which brings that calendar's turn forward to now, at most once a minute;
// so does an app's or a bot's nudge (`layers.refresh`). A calendar or book no longer linked, or gone, leaves the
// schedule at its turn. A copy built on Mercbot may refuse a home's notices (`mercbot.publish-check`, D-267), as its
// host does for a home it took down: 403, its turn left where it was. It may also refuse a turn (`mercbot.work-check`,
// kind "layer-sync", D-338), as it does for a home it paused or a linker it stopped: the turn passes, untaken.

/** How often a linked calendar or book is brought up to date when no notice says it changed. */
const EVERY_SECONDS = LAYER_TURN_SECONDS;
/** The least time between a calendar's turns that notices bring forward: its address is anyone's who has it. */
const NOTICE_FLOOR_SECONDS = 60;
/**
 * How long a sync's lease on its link lasts at most: a sync reads a few pages, each call bounded, so one that stopped
 * with its server (D-19) holds nothing past this.
 */
const LEASE_SECONDS = 5 * 60;
/** How often a home is looked at for linked calendars and books not on the schedule yet (adoptDue). */
const LOOK_HOME_SECONDS = 60 * 60;
/** The old Calendar's own calendars table: a home with it may still take the update that moves them (calendar-layer). */
const OLD_CALENDARS = "cal_calendars";
/** The most links one statement of a home's look puts on the schedule (adopt). */
const ADOPT_MOST = 500;
/** The links one look of the loop brings up to date: the rest wait for the next look, a minute later at most. */
const LOOK_MOST = 5;
/** What one turn reads of a calendar or book: as a job's. */
const BUDGET = Object.freeze({ pages: 2, pageSize: 50 });
const KINDS = Object.freeze({
  calendars: Object.freeze({ table: "calendars", providers: CALENDAR_PROVIDERS }),
  address_books: Object.freeze({ table: "address_books", providers: CONTACT_PROVIDERS })
});
const LINK_FIELDS = Object.freeze(["id", "workspaceId", "kind", "recordId", "linkedByUserId", "nextSyncAt"]);
const TOKEN = /^(\d+)\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{20,})$/u;

/**
 * @param {object} dependencies
 * @param {{ layerLinks: object }} dependencies.resources the apps feature's handles
 * @param {object} dependencies.gate the data gate, unwrapped (the layer's writes pass its locks as `ctx.layer`)
 * @param {{ loadTables: Function }} dependencies.registry
 * @param {() => { run: Function }} dependencies.connected the bots' connected apps, read at call time
 * @param {Function} dependencies.systemContext
 * @param {{ findById: (id: string, options?: object) => Promise<{ ownerUserId?: string | number | null } | null> }} dependencies.homes
 *   JSKIT's homes (workspaces): a home's owner, as whom the schedule reads a home's linked rows to find the ones not on it
 *   (never as whom it reads a provider)
 * @param {{ seal: (text: string) => string, base: () => string }} dependencies.webhooks appWebhooks.js: the copy's seal
 *   and its public address
 * @param {{ zoneOf: (options: object) => Promise<string> }} dependencies.homeZone the home's time zone (homeZone.js),
 *   which a CalDAV calendar's or a feed's floating times are read in
 * @param {import("@local/account/publish-check").PublishCheck | null} [dependencies.publishCheck] a copy's check of what
 *   a home publishes beyond itself (D-267), asked before a notice is taken; none takes every one
 * @param {import("@local/account/work-check").WorkCheck | null} [dependencies.workCheck] a copy's check of the work a
 *   home's apps start by themselves (D-338), asked before each turn the schedule takes; none takes every one
 */
export function createLayerSchedule({
  resources, gate, registry, connected, systemContext, webhooks, homes, homeZone, publishCheck = null, workCheck = null
}) {
  const { layerLinks, layerHomes } = resources;
  const mayPublish = publishGate(publishCheck);
  const mayWork = workGate(workCheck);
  const inHome = (workspaceId, reason) => ({ context: systemContext(reason).forWorkspace(String(workspaceId)) });
  const nextTurn = (seconds) => layerLinks.raw("now() + make_interval(secs => ?)", [Number(seconds)]);

  /**
   * A link's row, made or its linker kept (a calendar or book just linked, or found linked). A new one's first turn is
   * EVERY_SECONDS away: the link, or the catch-up that found it, has just read it, maybe in a run whose transaction
   * hasn't ended, so its calendar or book isn't there yet for another server's loop, which would take it off the
   * schedule.
   */
  async function note(workspaceId, kind, recordId, linkedBy) {
    const options = inHome(workspaceId, "a layer keeps a linked calendar or address book on the schedule");
    await retryLostInsertRace(options, () => layerLinks.withTransaction(options, async (txOptions) => {
      const [row] = await layerLinks.lockWhere({ kind, recordId: String(recordId) }, txOptions);
      const linkedByUserId = linkedBy ? String(linkedBy) : (row?.linkedByUserId ?? null);
      if (row) {
        if (String(row.linkedByUserId ?? "") !== String(linkedByUserId ?? "")) await layerLinks.patch(row.id, { linkedByUserId }, { ...txOptions, returning: "none" });
        return;
      }
      await layerLinks.create({ kind, recordId: String(recordId), linkedByUserId }, { ...txOptions, returning: "none" });
      await layerLinks.patchWhere({ kind, recordId: String(recordId) }, { nextSyncAt: nextTurn(EVERY_SECONDS) }, { ...txOptions, returning: "none" });
    }));
  }

  /**
   * A home's linked calendars and address books put on the schedule, each one not on it yet (D-254): a calendar the old
   * Calendar app's update moved into the home's shared calendars (upgrade calendar-layer) is copied there with no link on
   * the schedule, as the only linked row the layer didn't make. Each is put on as whoever linked it, else as no one's
   * (the old Calendar kept no one), its first turn now: the copy is in, with no link still reading it; a turn of no
   * one's asks no provider and says, as its problem, to link it again. Its rows are read as the home's owner. Two reads
   * a kind (its linked rows, its links on the schedule) and one write of the links it adds (a statement each ADOPT_MOST),
   * whatever the home holds; a link another call put on meanwhile is kept as it is.
   * Answers whether the home may still take that update (it has the old Calendar's calendars), so it's looked at again.
   */
  async function adopt(workspaceId) {
    const options = inHome(workspaceId, "the layers' schedule looks for linked calendars and address books not on it");
    const tables = await registry.loadTables(options);
    const live = (key) => tables.some((entry) => !entry.obsolete && entry.key === key);
    const owner = (await homes.findById(String(workspaceId), options))?.ownerUserId ?? null;
    const ctx = { options, actor: { type: "system", id: null, name: "Layers" }, via: { kind: "layer" }, person: owner ? String(owner) : null };
    const rec = layerRecords(gate, ctx, tables);
    for (const [kind, { table, providers }] of Object.entries(KINDS)) {
      if (!live(table)) continue;
      const linked = await everyRow(rec, table, linkedWhere(Object.keys(providers)));
      if (!linked.length) continue;
      const kept = new Set((await layerLinks.queryAll({ filters: { kind } }, options)).map((row) => String(row.recordId)));
      // As whoever linked it; a copy names no one (the old app's rows were any member's to edit, so its account and id
      // are no one's word), and goes on as no one's: its turn asks for it to be linked again, using no account (the
      // person's rule, 6 Dec 2026). Its first turn is now (next_sync_at's default).
      const added = linked.filter((entry) => !kept.has(String(entry.id)))
        .map((record) => ({ kind, recordId: String(record.id), linkedByUserId: record.linked_by ? String(record.linked_by) : null }));
      for (let start = 0; start < added.length; start += ADOPT_MOST) {
        await layerLinks.createMany(added.slice(start, start + ADOPT_MOST), {
          ...options,
          onConflict: { keys: ["workspaceId", "kind", "recordId"], action: "ignore" },
          returning: "none"
        });
      }
    }
    return live(OLD_CALENDARS);
  }

  /**
   * The homes whose look has come (layer_homes), a few a look, each claimed with SKIP LOCKED and given its next look in
   * an hour before it is looked at; one with no old Calendar left leaves the list. One that fails is said in the log and
   * looked at again in an hour.
   */
  async function adoptDue() {
    const anyHome = { context: systemContext("the layers' schedule takes the homes whose look has come") };
    for (let done = 0; done < LOOK_MOST; done += 1) {
      const home = await layerHomes.withTransaction(anyHome, async (txOptions) => {
        const [due] = await layerHomes.claim({ filters: { due: true }, sort: ["nextLookAt"], take: 1 }, { ...txOptions, fields: ["id", "workspaceId"] });
        if (due) await layerHomes.patchWhere({ id: String(due.id) }, { nextLookAt: nextTurn(LOOK_HOME_SECONDS) }, { ...txOptions, returning: "none" });
        return due ?? null;
      });
      if (!home) return;
      try {
        const again = await adopt(home.workspaceId);
        if (!again) await layerHomes.deleteWhere({ id: String(home.id) }, inHome(home.workspaceId, "a home with no old Calendar leaves the layers' looks"));
      } catch (error) {
        console.warn("The layers' schedule couldn't look at a home's linked calendars and address books; it looks again in an hour.", error);
      }
    }
  }

  /** A link off the schedule (unlinked, or gone). */
  async function forget(workspaceId, kind, recordId) {
    await layerLinks.deleteWhere({ kind, recordId: String(recordId) }, inHome(workspaceId, "a layer takes an unlinked calendar or address book off the schedule"));
  }

  /** A home's links' turns brought forward to now: one (`recordId`), or every one of a kind. */
  async function nudge(workspaceId, kind, recordId = "") {
    const filters = { kind, ...(recordId ? { recordId: String(recordId) } : {}) };
    await layerLinks.patchWhere(filters, { nextSyncAt: layerLinks.raw("now()") }, { ...inHome(workspaceId, "a layer's sync is asked for now"), returning: "none" });
  }

  /**
   * A sync's lease on a link (D-15): every sync of one calendar or book, whatever asks it (the schedule's turn, a part's
   * Sync, an app's button, a bot's link) and on whichever server, claims it first, so two never read it at once and
   * make the same events or contacts twice. Claimed in one statement while it is free (none, or ended), on the
   * database's clock; a link not on the schedule yet is put on first. Answers the way to let it go, or null while
   * another sync holds it.
   */
  async function lease(workspaceId, kind, recordId) {
    const options = inHome(workspaceId, "a sync holds a linked calendar or address book");
    const token = randomUUID();
    const claim = () => layerLinks.patchWhere(
      { kind, recordId: String(recordId), leaseFree: true },
      { leaseUntil: nextTurn(LEASE_SECONDS), leaseToken: token },
      { ...options, returning: "count" }
    );
    let claimed = await claim();
    if (!claimed) {
      await note(workspaceId, kind, recordId, "");
      claimed = await claim();
    }
    if (!claimed) return null;
    return () => layerLinks.patchWhere({ kind, recordId: String(recordId), leaseToken: token }, { leaseUntil: null, leaseToken: null }, { ...options, returning: "none" });
  }

  /** What a layer of one home is told of its calendars or books: the schedule, bound to them. */
  const forHome = (workspaceId, kind) => Object.freeze({
    note: (record) => note(workspaceId, kind, record.id, record.linked_by || ""),
    forget: (recordId) => forget(workspaceId, kind, recordId),
    lease: (recordId) => lease(workspaceId, kind, recordId)
  });

  /** The platform's address for a calendar's notices, and its seal. */
  const sealOf = (workspaceId, calendarId) => webhooks.seal(`layer ${workspaceId} ${calendarId}`);
  const address = (workspaceId, calendarId) => `${webhooks.base()}/api/hooks/layers/${workspaceId}.${calendarId}.${sealOf(workspaceId, calendarId)}`;

  /**
   * The home and calendar a notice's address names, when the server sealed it (null otherwise); refused 403, in
   * Mercbot's own words, for a home the copy's publish check refuses (D-267). The notices route asks it of Microsoft's
   * check of an address too.
   */
  async function listening(token) {
    const named = addressed(token);
    if (!named) return null;
    const answer = await mayPublish({ kind: "layer-notice", workspaceId: named.workspaceId, subjectId: named.calendarId });
    if (!answer.ok) throw new WebhookError(403, "This calendar isn't taking notices.", "apps_layer_hook_refused");
    return named;
  }

  /**
   * A provider's notice at a calendar's address (POST /api/hooks/layers/:token), when the address is one the server
   * sealed and its home takes notices (listening): its calendar's turn brought forward to now, unless it has come
   * already or its last turn was under NOTICE_FLOOR_SECONDS ago, so however many notices come (its address is anyone's
   * who has it), they bring at most one turn a minute. Answers whether the calendar is on the schedule: an address
   * whose calendar isn't takes no notice (404).
   */
  async function notice(token) {
    const named = await listening(token);
    if (!named) return false;
    const options = inHome(named.workspaceId, "a calendar's notice brings its turn forward");
    const filters = { kind: "calendars", recordId: String(named.calendarId) };
    const brought = await layerLinks.patchWhere({ ...filters, turnForwardable: NOTICE_FLOOR_SECONDS }, { nextSyncAt: layerLinks.raw("now()") }, { ...options, returning: "count" });
    if (brought) return true;
    return (await layerLinks.queryAll({ filters, take: 1, fields: ["id"] }, options)).length > 0;
  }

  /** The home and calendar an address names, when the server sealed it; else null (Microsoft's check too). */
  function addressed(token) {
    const [, workspaceId, calendarId, seal] = TOKEN.exec(String(token || "")) || [];
    if (!workspaceId) return null;
    const expected = Buffer.from(sealOf(workspaceId, calendarId));
    const given = Buffer.from(seal);
    return expected.length === given.length && timingSafeEqual(expected, given) ? { workspaceId, calendarId } : null;
  }

  /** One link brought up to date, as its linker: a calendar kept current (its notices renewed), a book synced. */
  async function bringUpToDate(link) {
    const options = inHome(link.workspaceId, "a layer brings a linked calendar or address book up to date");
    // Its records as the person who linked it (D-254), so a home's private events or contacts (D-138) are theirs to keep.
    const person = link.linkedByUserId ? String(link.linkedByUserId) : null;
    const ctx = { options, actor: { type: "system", id: null, name: link.kind === "calendars" ? "Calendars" : "Address books" }, via: { kind: "layer" }, person };
    const tables = await registry.loadTables(options);
    const { table, providers } = KINDS[link.kind] || {};
    const kept = tables.some((entry) => !entry.obsolete && entry.key === table);
    if (!table || !kept) return forget(link.workspaceId, link.kind, link.recordId);
    const rec = layerRecords(gate, ctx, tables);
    const ask = layerAsk({ connected, systemContext }, {
      workspaceId: String(link.workspaceId),
      actorOf: (owner) => owner.linked_by || link.linkedByUserId || "",
      providers,
      missing: "no one is kept as the person who linked it: link it again"
    });
    const schedule = forHome(link.workspaceId, link.kind);
    if (link.kind === "calendars") {
      const notices = { address: (_provider, calendarId) => address(link.workspaceId, calendarId), token: (calendarId) => webhooks.seal(`calendar ${calendarId}`) };
      const zone = () => homeZone.zoneOf(options);
      const layer = createCalendarSync({ rec, ask, notices, schedule, budget: BUDGET, zone, together: rec.together });
      const answer = await layer.keepCurrent(link.recordId);
      if (answer.unlinked) await forget(link.workspaceId, link.kind, link.recordId);
      return;
    }
    const answer = await createContactsSync({ rec, ask, schedule, budget: BUDGET, together: rec.together }).sync(link.recordId);
    if (answer.unlinked) await forget(link.workspaceId, link.kind, link.recordId);
  }

  /**
   * The links whose turn has come, at most LOOK_MOST, each claimed and given its next turn, then brought up to date unless
   * a copy's check refuses it (its turn passes); one that fails is said in the log and tried again at its next turn.
   * Answers whether more may be due.
   */
  async function runDue() {
    await adoptDue();
    const anyHome = { context: systemContext("the layers' schedule takes the links whose turn has come") };
    let done = 0;
    for (; done < LOOK_MOST; done += 1) {
      const link = await layerLinks.withTransaction(anyHome, async (txOptions) => {
        const [due] = await layerLinks.claim({ filters: { due: true }, sort: ["nextSyncAt"], take: 1 }, { ...txOptions, fields: LINK_FIELDS });
        if (due) await layerLinks.patchWhere({ id: String(due.id) }, { nextSyncAt: nextTurn(EVERY_SECONDS) }, { ...txOptions, returning: "none" });
        return due ?? null;
      });
      if (!link) return false;
      try {
        const item = { kind: "layer-sync", workspaceId: link.workspaceId, subjectId: link.recordId, userId: link.linkedByUserId ?? null };
        if ((await mayWork(item)).ok) await bringUpToDate(link);
      } catch (error) {
        console.warn("A layer couldn't bring a linked calendar or address book up to date; it tries again at its next turn.", error);
      }
    }
    return done === LOOK_MOST;
  }

  return Object.freeze({
    forHome,
    note,
    forget,
    adopt,
    lease,
    nudge,
    address,
    addressed,
    listening,
    notice,
    runDue
  });
}
