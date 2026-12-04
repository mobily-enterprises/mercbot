import { timingSafeEqual } from "node:crypto";
import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { CALENDAR_PROVIDERS, createCalendarSync } from "./calendarSync.js";
import { CONTACT_PROVIDERS, createContactsSync } from "./contactsSync.js";
import { layerAsk, layerRecords } from "./layerAccess.js";

// The layers' schedule (D-254): the platform, not an app, keeps each home's linked calendars and address books current.
// Each linked one has a row (layer_links) with its home, who linked it and its next turn, every 15 minutes; the apps'
// background loop (on the one server that claims shared work) takes the rows whose turn has come, a few a look, each
// claimed with SKIP LOCKED and its next turn set before it is worked, then brings it up to date as the person who linked
// it, with no app's job. Google's and Outlook's notices come to an address of the platform's own, one a calendar
// (/api/hooks/layers/<home>.<calendar>.<seal>), which brings that calendar's turn forward to now; so does an app's or
// a bot's nudge (`layers.refresh`). A calendar or book no longer linked, or gone, leaves the schedule at its turn.

/** How often a linked calendar or book is brought up to date when no notice says it changed. */
const EVERY_SECONDS = 15 * 60;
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
 * @param {{ seal: (text: string) => string, base: () => string }} dependencies.webhooks appWebhooks.js: the copy's seal
 *   and its public address
 */
export function createLayerSchedule({ resources, gate, registry, connected, systemContext, webhooks }) {
  const { layerLinks } = resources;
  const inHome = (workspaceId, reason) => ({ context: systemContext(reason).forWorkspace(String(workspaceId)) });
  const nextTurn = (seconds) => layerLinks.raw("now() + make_interval(secs => ?)", [Number(seconds)]);

  /** A link's row, made or its linker kept, its turn now (a calendar or book just linked, or found linked). */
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
    }));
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

  /** What a layer of one home is told of its calendars or books: the schedule, bound to them. */
  const forHome = (workspaceId, kind) => Object.freeze({
    note: (record) => note(workspaceId, kind, record.id, record.linked_by || ""),
    forget: (recordId) => forget(workspaceId, kind, recordId)
  });

  /** The platform's address for a calendar's notices, and its seal. */
  const sealOf = (workspaceId, calendarId) => webhooks.seal(`layer ${workspaceId} ${calendarId}`);
  const address = (workspaceId, calendarId) => `${webhooks.base()}/api/hooks/layers/${workspaceId}.${calendarId}.${sealOf(workspaceId, calendarId)}`;

  /**
   * A provider's notice at a calendar's address (POST /api/hooks/layers/:token): its calendar's turn brought forward,
   * when the address is one the server sealed. Answers whether it was.
   */
  async function notice(token) {
    const named = addressed(token);
    if (named) await nudge(named.workspaceId, "calendars", named.calendarId);
    return Boolean(named);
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
    const ctx = { options, actor: { type: "system", id: null, name: link.kind === "calendars" ? "Calendars" : "Address books" }, via: { kind: "layer" } };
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
      const answer = await createCalendarSync({ rec, ask, notices, schedule, budget: BUDGET }).keepCurrent(link.recordId);
      if (answer.unlinked) await forget(link.workspaceId, link.kind, link.recordId);
      return;
    }
    const answer = await createContactsSync({ rec, ask, schedule, budget: BUDGET }).sync(link.recordId);
    if (answer.unlinked) await forget(link.workspaceId, link.kind, link.recordId);
  }

  /**
   * The links whose turn has come, at most LOOK_MOST, each claimed and given its next turn, then brought up to date; one
   * that fails is said in the log and tried again at its next turn. Answers whether more may be due.
   */
  async function runDue() {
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
        await bringUpToDate(link);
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
    nudge,
    address,
    addressed,
    notice,
    runDue
  });
}
