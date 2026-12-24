import { retryLostInsertRace } from "@jskit-ai/database-runtime/shared";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { GateError } from "./validate.js";
import { appBotOf } from "./appBots.js";
import { personOf } from "./scriptConnected.js";

// Sending without a button press (D-137): an app's jobs and public forms may notify the home's members (a message from
// the home's main bot in each one's chat with it) and send email from one of the home's connected mailboxes, each only
// when the app's owners and admins switched it on (`apps.sending`), within a daily limit for the app (`daily`, 50 unless
// they choose 1 to 500) counted in the database by the home's day (its time zone, D-140), so every server counts the
// same (`app_send_counts`) and the day ends at the home's midnight; past a limit, a send is refused 429; a public form's
// emails reach one address at most VISITOR_DAILY times a day, so a visitor can't use it to mail someone over and over.
// Each send is in the app's activity. The bots make them (mercbot.app-connected: appMessages.js). The Builder's skill
// states both limits (building-apps.md, tied to these by skillStatedLimits.test.js).
export const SEND_DAILY = Object.freeze({ standard: 50, max: 500 });
export const VISITOR_DAILY = 3;
// A script's message to a person in their chat with the app's bot (D-147): its length, and how many one app sends one
// person a day, whatever its sending switches say (it stays inside the person's own chat).
const TELL = Object.freeze({ chars: 2000, daily: 20 });
const TO_MAX = 10;
// Days' send counts kept (the limits read today's), and the sweep's batches.
const SENT_DAYS = 90;
const PRUNE_BATCH = 1000;
const PRUNE_BATCHES = 50;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

/** A refusal of a send, in words for the app's people. */
const refused = (message, code) => new GateError(409, message, { code });
/** A send past one of its daily limits: a limit, 429, until the home's next day. */
const limited = (message) => new GateError(429, message, { code: "apps_send_limit" });
/** How many of a thing, as people say it: "1 email", "3 emails". */
const counting = (count, thing) => `${count} ${thing}${count === 1 ? "" : "s"}`;

/** An app's sending settings, as stored or none: { notify, email, account, daily }. */
export const sendingOf = (app) => ({
  notify: Boolean(app?.sending?.notify),
  email: Boolean(app?.sending?.email),
  account: app?.sending?.account ?? null,
  daily: Number(app?.sending?.daily) || SEND_DAILY.standard
});

/**
 * @param {object} dependencies
 * @param {Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle>} dependencies.resources
 *   AppsFeature's handles: apps, appSendCounts and auditEvents
 * @param {() => import("./types.js").AppConnected} dependencies.connected read at call time: the bots' (mailboxes,
 *   members, managers, notifyMembers, sendEmail, tellPerson)
 * @param {{ findBot: Function, liveMainBot: Function }} dependencies.directory the bots' directory (records.directory),
 *   whose the app's bot is (appBotOf)
 * @param {{ today: (options: object) => Promise<string> }} dependencies.homeZone the home's day, which sends are counted by
 *   (homeZone.js, the one the server keeps for every part)
 */
export function createAppSending({ resources, connected, directory, homeZone }) {
  const { apps: appRows, appSendCounts, auditEvents } = resources;

  /**
   * Owners and admins switch an app's sending on or off and choose its mailbox and daily limit: `input` as the Logic tab
   * sends it; the mailbox must be one of the home's connected ones. Audited.
   */
  async function choose(actor, app, input, options) {
    const daily = Math.trunc(Number(input?.daily ?? SEND_DAILY.standard));
    if (!(daily >= 1 && daily <= SEND_DAILY.max)) {
      throw new GateError(400, `The daily limit is 1 to ${SEND_DAILY.max}.`, { code: "apps_sending_daily_invalid" });
    }
    const account = input?.account ? String(input.account) : null;
    if (account && !(await connected().mailboxes(options)).some((mailbox) => mailbox.id === account)) {
      throw new GateError(400, "That mailbox isn't one of the home's connected Gmail, Outlook or Email (any provider) accounts.", { code: "apps_sending_mailbox_unknown" });
    }
    if (input?.email && !account) throw new GateError(400, "Choose the mailbox the app's email goes from.", { code: "apps_sending_mailbox_missing" });
    const sending = { notify: Boolean(input?.notify), email: Boolean(input?.email), account, daily };
    await appRows.withTransaction(options, async (txOptions) => {
      await appRows.patch(app.id, { sending }, { ...txOptions, returning: "none" });
      await auditEvents.create({ actor, via: { kind: "app", appId: app.id }, action: "app", changes: { sending: { name: app.name, ...sending } } }, { ...txOptions, returning: "none" });
    });
    return sending;
  }

  /** Today's counts of an app's sends (the home's day): { notices, emails }. */
  async function today(app, options) {
    const rows = await appSendCounts.queryAll({ filters: { appId: app.id, day: await homeZone.today(options) } }, passedOn(options));
    const counts = Object.fromEntries(rows.map((row) => [row.what, row.count]));
    return { notices: counts.notice ?? 0, emails: counts.email ?? 0 };
  }

  /**
   * Today's counts for the app, each of `limits` ({ what, cap, by }) `by` more, all or none: answers the first limit
   * that more would pass, counting nothing, or null once every one is counted. The rows are locked together, in `what`
   * order, so a send refused by one of its limits counts against none of the others.
   */
  async function counted(appId, limits, options) {
    const day = await homeZone.today(options);
    return retryLostInsertRace(options, () => appSendCounts.withTransaction(passedOn(options), async (txOptions) => {
      const whats = limits.map((limit) => limit.what);
      const rows = new Map((await appSendCounts.lockWhere({ appId, day, whats }, { ...txOptions, sort: ["what"] })).map((row) => [row.what, row]));
      const passed = limits.find(({ what, cap, by }) => (rows.get(what)?.count ?? 0) + by > cap);
      if (passed) return passed;
      const kept = limits.filter(({ what }) => rows.has(what));
      const added = limits.filter(({ what }) => !rows.has(what));
      if (kept.length) {
        const changes = kept.map(({ what, by }) => ({ id: rows.get(what).id, count: rows.get(what).count + by }));
        await appSendCounts.patchMany(changes, { ...txOptions, returning: "none" });
      }
      if (added.length) await appSendCounts.createMany(added.map(({ what, by }) => ({ appId, day, what, count: by })), { ...txOptions, returning: "none" });
      return null;
    }));
  }

  /**
   * Days' counts past SENT_DAYS, in every home (the hourly sweep, `options` the system's): a batch of a thousand at a
   * time (ix_app_send_counts_day), at most PRUNE_BATCHES of them a sweep.
   */
  async function prune(options) {
    const before = new Date(Date.now() - SENT_DAYS * 86_400_000).toISOString().slice(0, 10);
    for (let batch = 0; batch < PRUNE_BATCHES; batch += 1) {
      const old = await appSendCounts.queryAll({ filters: { dayBefore: before }, fields: ["id"], take: PRUNE_BATCH }, passedOn(options));
      if (old.length) await appSendCounts.deleteWhere({ id: old.map((row) => String(row.id)) }, passedOn(options));
      if (old.length < PRUNE_BATCH) return;
    }
  }

  const recorded = (ctx, app, sent) => auditEvents.create(
    { actor: ctx.actor, via: ctx.via || { kind: "app", appId: app.id }, action: "sent", changes: { sent: { app: app.name, ...sent } } },
    { ...passedOn(ctx.options), returning: "none" }
  );

  /**
   * A notice to members: `to` a member's id, a list of them (20 at most) or "owners" (the home's owners and admins);
   * `text` up to 1,000 characters, which they read as "From <app>: <text>". Refused unless the app may notify, past its
   * daily limit (each person reached counts one), or for someone who isn't in the home.
   */
  async function notify(ctx, app, { to, text } = {}) {
    const settings = sendingOf(app);
    if (!settings.notify) throw refused("This app may not notify members: an owner or admin switches it on in the app's Logic tab.", "apps_notify_off");
    const words = String(text ?? "").trim();
    if (!words || words.length > 1000) throw refused("A notice is 1 to 1,000 characters.", "apps_notify_invalid");
    const call = { context: ctx.options.context };
    const asked = to === "owners" ? await connected().managers(call) : [to].flat().map(String);
    const home = new Set((await connected().members(call)).map(String));
    const userIds = [...new Set(asked)];
    if (!userIds.length || userIds.length > 20 || userIds.some((id) => !home.has(id))) {
      throw refused("A notice goes to someone in the home (by id), up to 20 of them, or to \"owners\".", "apps_notify_invalid");
    }
    if (await counted(app.id, [{ what: "notice", cap: settings.daily, by: userIds.length }], call)) {
      throw limited(`This app has sent its ${counting(settings.daily, "notice")} for today.`);
    }
    await connected().notifyMembers(call, { userIds, text: `From ${app.name}: ${words}` });
    await recorded(ctx, app, { kind: "notice", to: userIds.length });
    return { notified: userIds.length };
  }

  /**
   * An email from the app's mailbox: `to` an address or a list (10 at most), `subject` up to 300 characters and `text`
   * up to 20,000. Refused unless the app may send email, past its daily limit (one a message), and for a public form
   * (`visitor`) past VISITOR_DAILY emails to one address a day.
   */
  async function email(ctx, app, { to, subject, text } = {}, { visitor = false } = {}) {
    const settings = sendingOf(app);
    if (!settings.email || !settings.account) {
      throw refused("This app may not send email: an owner or admin switches it on, with a mailbox, in the app's Logic tab.", "apps_email_off");
    }
    const addresses = [...new Set([to].flat().map((address) => String(address ?? "").trim().toLowerCase()))];
    if (!addresses.length || addresses.length > TO_MAX || addresses.some((address) => !EMAIL.test(address))) {
      throw refused(`An email goes to 1 to ${TO_MAX} valid addresses.`, "apps_email_invalid");
    }
    const title = String(subject ?? "").trim();
    const body = String(text ?? "");
    if (!title || title.length > 300 || !body.trim() || body.length > 20000) {
      throw refused("An email has a subject (up to 300 characters) and a text (up to 20,000).", "apps_email_invalid");
    }
    const call = { context: ctx.options.context };
    const toEach = visitor ? addresses.map((address) => ({ what: `to:${address}`, cap: VISITOR_DAILY, by: 1, address })) : [];
    const passed = await counted(app.id, [...toEach, { what: "email", cap: settings.daily, by: 1 }], call);
    if (passed?.address) throw limited(`This form has emailed ${passed.address} ${VISITOR_DAILY} times today.`);
    if (passed) throw limited(`This app has sent its ${counting(settings.daily, "email")} for today.`);
    // The person it goes out for: a job's own (who saved it or switched it on), a member's who submitted a form; none for
    // a visitor. A mailbox its connector keeps for themselves sends only for them (appMessages.js), refused like a switch.
    const writer = visitor || ctx.visitor ? "" : String(Object.hasOwn(ctx, "person") ? ctx.person ?? "" : personOf(ctx.options));
    const email = { account: settings.account, to: addresses, subject: title, text: body, ...(writer ? { writer } : {}) };
    const sent = await connected().sendEmail(call, email).catch((error) => {
      if (error?.code === "apps_email_mailbox_kept") throw refused(error.message, error.code);
      throw error;
    });
    await recorded(ctx, app, { kind: "email", to: addresses.length, subject: title.slice(0, 120), ...(sent?.simulated ? { logged: true } : {}) });
    return { sent: addresses.length, ...(sent?.simulated ? { logged: true } : {}) };
  }

  /**
   * A job's `notify.member(...)` or `notify.email(...)` (`name`: member or email): the app as it is now; a draft's
   * preview only says what it would send.
   */
  async function fromRun(ctx, appId, name, input) {
    const app = await appRows.get(String(appId), { fields: ["id", "name", "sending"] }, passedOn(ctx.options));
    if (ctx.practice) {
      ctx.practice.simulated.push({ sent: { kind: name === "email" ? "email" : "notice" }, script: ctx.via?.script });
      return { simulated: true };
    }
    return name === "email" ? email(ctx, app, input) : notify(ctx, app, input);
  }

  /**
   * A job's or a button's `chat.tell(person, text)` (D-147): one person of the home (by id) told `text` (1 to TELL.chars
   * characters) in their own chat with the app's bot, as that bot, which they can answer there; at most TELL.daily a day
   * to one person from one app. Never on a public app's visitor's run; a draft's preview only says it would.
   */
  async function tellFromRun(ctx, appId, [to, text] = []) {
    if (ctx.visitor) throw refused("Only the home's people are told things in their chat with the app's bot: a public app's visitors aren't.", "apps_tell_visitor");
    if (ctx.practice) {
      ctx.practice.simulated.push({ sent: { kind: "message" }, script: ctx.via?.script });
      return { simulated: true };
    }
    const app = await appRows.get(String(appId), { fields: ["id", "name", "botId"] }, passedOn(ctx.options));
    const words = String(text ?? "").trim();
    if (!words || words.length > TELL.chars) throw refused(`A message is 1 to ${TELL.chars.toLocaleString("en")} characters.`, "apps_tell_invalid");
    const call = { context: ctx.options.context };
    const person = String(to ?? "");
    if (!(await connected().members(call)).map(String).includes(person)) throw refused("A message goes to someone in the home, by their id.", "apps_tell_invalid");
    const bot = await appBotOf(app, directory, call);
    if (!bot) throw refused("This home has no bot to say it: an owner or admin chooses a main bot in Settings.", "apps_bot_missing");
    if (await counted(app.id, [{ what: `tell:${person}`, cap: TELL.daily, by: 1 }], call)) {
      throw limited(`This app has told this person ${TELL.daily} things today.`);
    }
    await connected().tellPerson(call, { appId: app.id, title: app.name, botId: bot.id, userId: person, text: words });
    await recorded(ctx, app, { kind: "message", to: 1 });
    return { told: true };
  }

  /**
   * A date-and-time field's reminder (D-334, reminders.js), `to` "members" (everyone in the home) or the ids of the record's
   * people: a notice from the home's main bot, as an app's is, to those still in the home; its words are the platform's,
   * so no app's switch or daily limit holds it; `mayRead` (null for a table everyone reads) keeps it to those who may
   * read the record (reminders.js). Answers how many it reached.
   */
  async function remind(call, { to, text, mayRead = null }) {
    const home = (await connected().members(call)).map(String);
    const named = to === "members" ? home : [...new Set(to)].filter((id) => home.includes(id));
    const userIds = [];
    for (const id of named) if (!mayRead || (await mayRead(id))) userIds.push(id);
    if (userIds.length) await connected().notifyMembers(call, { userIds, text });
    return userIds.length;
  }

  return Object.freeze({
    choose,
    remind,
    today,
    notify,
    email,
    fromRun,
    tellFromRun,
    prune
  });
}

