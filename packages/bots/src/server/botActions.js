// The bot's actions, each a write that goes through approvals.decide() first, and what
// the tools share with them: the calendar apps, how a time zone is said, an app's card and
// finding a routine.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { listInWords } from "@local/account/list-in-words";
import { connectedKey, sendOrSimulate } from "./connectedApps.js";
import * as caldav from "./caldavApps.js";
import * as github from "./githubApps.js";
import * as google from "./googleApps.js";
import * as ics from "./icsApps.js";
import * as microsoft from "./microsoftApps.js";
import { describeRun, nextRunAt } from "./routineSchedule.js";
import { MAIL_ACTIONS } from "./mailTools.js";
import { DRIVE_ACTIONS } from "./driveTools.js";
import { CONTACT_ACTIONS } from "./contactTools.js";
import { GITHUB_ACTIONS } from "./githubTools.js";
import { CONNECTOR_ACTIONS } from "./connectorTools.js";
import { SIGN_IN_CODE_ACTIONS } from "./signInCodes.js";
import { SEDNA_ACTIONS } from "./sednaActions.js";
import { FILE_ACTIONS } from "./fileTools.js";
import { ROOM_ACTIONS } from "./roomTools.js";
import { BOT_CARD_ACTIONS } from "./hireTools.js";
import { TABLE_ACTIONS, tableCtx } from "./tableTools.js";
import { LAYER_ACTIONS } from "./layerTools.js";
import { COMMAND_ACTIONS } from "./commandTools.js";
import { additionsChange, changeRefusal, mayChangeBot } from "./botAdditions.js";
import { createBulkData } from "./bulkData.js";

export const EMAIL_ADDRESS = /[^\s<>,;"]+@[^\s<>,;"]+\.[a-z]{2,}/iu;

/**
 * Nine or more digits in a run (a phone or card number), not counting a date written as 2026-05-03: each date is set
 * apart before the runs are found, so the digits beside it are counted on their own.
 */
const hasLongNumber = (text) => [...String(text).replace(/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/gu, "|").matchAll(/\+?\d[\d\s().-]{7,}\d/gu)]
  .some(([found]) => found.replace(/\D/gu, "").length >= 9);

/**
 * What the home's common knowledge may never hold (D-113, the notebook's refusals before it): an email address or nine
 * or more digits, which everyone in the home and every bot would read; null when it holds neither. Vault passwords are
 * refused where a turn can read the vault (commonKnowledge.js).
 * @param {string} text
 */
export function commonKnowledgeRefusal(text) {
  if (EMAIL_ADDRESS.test(text) || hasLongNumber(text)) {
    return "That has contact or card details, which never go in the home's common knowledge. Leave them out.";
  }
  return null;
}
// Which code speaks to each calendar app (D-31).
// A CalDAV calendar (iCloud, Fastmail, Nextcloud…) answers as Google's and Outlook's do (docs/providers.md).
export const CALENDARS = { "google-calendar": google, outlook: microsoft, caldav, "ics-feed": ics };

/** A time zone as people say it: Australia/Perth is "Perth time". */
export const zoneName = (zone) => (zone && zone !== "UTC" ? `${zone.split("/").pop().replace(/_/gu, " ")} time` : "UTC");

/**
 * An app as a chat row shows it: its logo, name and colour, from the catalogue.
 * @param {import("@local/integrations/server/types").Integrations} integrations
 * @param {string} pluginId
 */
export function appCard(integrations, pluginId) {
  const plugin = integrations.app(pluginId);
  return plugin
    ? { id: plugin.id, name: plugin.name, logo: plugin.logo, logoImage: plugin.logoImage, color: plugin.color, icon: plugin.icon }
    : { id: pluginId };
}

/**
 * The calendar account an action uses, and its app for the event row's logo and link.
 * @param {import("./types.js").AppAccess} access
 * @param {string} [account]
 */
async function calendarAccount({ integrations, call, skip, changes = false, writer }, account) {
  // A change with it, as the run's context says (`changes`): one its connector keeps for themselves is refused at the yes.
  const entry = await connectedKey({ integrations, call, skip, changes, writer }, Object.keys(CALENDARS), "calendar", account);
  return { entry, app: appCard(integrations, entry.pluginId) };
}

/**
 * What a calendar change tells other people, as a test copy logs it instead (D-69): only a change
 * that reaches guests or an organiser has one, as only those ask first when the bot thought of them.
 */
const calendarEffect = (kind, summary, entry, details) => ({ kind, summary, details: { calendar: entry.account, ...details } });

/**
 * The chat's event row (calendarLine's "Added "Lunch" to your calendar, which the home shares", with a link to open the
 * event), and what the bot is told to report: times in the calendar's zone, the link, and each guest's answer.
 */
const calendarEvent = (text, detail, { link: given, ...event }, app) => {
  const guests = event.guests?.length
    ? `guests: ${event.guests.map((guest) => `${guest.email} (${guest.answer || "no answer yet"})`).join(", ")}`
    : "nobody invited";
  const link = webLink(given);
  return {
    kind: "event",
    role: "system",
    body: {
      text,
      detail:
        `${detail} ${event.start} to ${event.end}${event.timeZone ? ` (${event.timeZone})` : ""}; ` +
        `${guests}.${link ? ` Link: ${link}` : ""}`,
      ...(link ? { link, linkText: "Open the event", app } : {})
    },
    result: { ...event, ...(link ? { link } : {}), sayTimesAs: zoneName(event.timeZone) }
  };
};

/** A CSV's text as a card keeps it to compare (change_many_records): the file it reads at the yes must be the same. */
export const csvPrint = (csv) => createHash("sha256").update(String(csv)).digest("hex");

/**
 * A change of many records as its card and the person's rules read it (D-311): "add 8 records to Shopping: Milk, Eggs,
 * Bread, Rice, Tea and 3 more", "take 3 things off To-dos, 2 added by Priya: …, leaving it empty", "change 6 records
 * of Deals, 3 added by Priya and 1 by Sam: …".
 * @param {{ tableName?: string, table: string, changes?: Array<{ title: string, obsolete?: boolean, takeOff?: boolean }>,
 *   csv?: { kind: string, rows: number, away?: number },
 *   titles?: string[], whose?: Array<{ name: string, records: number }>, empties?: boolean }} args
 */
function manyRecordsWords(args) {
  const name = args.tableName || args.table;
  const { changes } = args;
  const count = changes ? changes.length : args.csv.rows;
  const titles = changes ? changes.map((change) => change.title) : args.titles || [];
  const records = `${count} record${count === 1 ? "" : "s"}`;
  // Put away, or a list's take-off field ticked (appTools.js manyRecords, D-311): things taken off, one by one or a file's
  // every row.
  const away = changes ? changes.every((change) => change.obsolete || change.takeOff) : args.csv.away === count;
  const what = args.csv?.kind === "import"
    ? `add ${records} to ${name}`
    : away ? `take ${count} thing${count === 1 ? "" : "s"} off ${name}` : `change ${records} of ${name}`;
  const shown = titles.slice(0, 5);
  const more = count - shown.length;
  const named = shown.length ? `: ${more > 0 ? `${shown.join(", ")} and ${more} more` : listInWords(shown)}` : "";
  const whose = (args.whose || []).map(({ name: by, records: added }, index) => `${added} ${index ? "by" : "added by"} ${by}`);
  return `${what}${whose.length ? `, ${listInWords(whose)}` : ""}${named}${args.empties ? ", leaving it empty" : ""}`;
}

/**
 * What a many-records card adds after its question (appTools.js manyRecords): the records the reply changed before it
 * passed the line, which stay changed (" 5 others of Shopping were changed a moment ago and stay changed.").
 */
function manyRecordsAfter(args) {
  const earlier = Number(args.earlier) || 0;
  if (!earlier) return "";
  const name = args.tableName || args.table;
  return ` ${earlier} other${earlier === 1 ? "" : "s"} of ${name} ${earlier === 1 ? "was" : "were"} changed a moment ago and ` +
    `${earlier === 1 ? "stays" : "stay"} changed.`;
}

/** Whether `error` is a refusal of one record's change (the data gate's, in its words), not the server's own failure. */
const refusal = (error) => {
  const status = Number(error?.statusCode ?? error?.status);
  return status >= 400 && status < 500;
};

/**
 * A link from outside (a calendar event's page, a drive file's, an app's) as a chat's message keeps it: only a web
 * address (http or https), else "", so one at any other (javascript:, data:) never reaches a page that would run it when
 * pressed. The server's twin of the timeline's own check (MercbotTimeline.vue `webLink`; security pass, 2026-12-06).
 * @param {unknown} link
 */
export function webLink(link) {
  try {
    return ["http:", "https:"].includes(new URL(String(link ?? "")).protocol) ? String(link) : "";
  } catch {
    return "";
  }
}

/**
 * A calendar a change is in, as its card says it, in words (the owner, 20 Dec 2026: fewer addresses on screen):
 * "your calendar, which the home shares" (every connected account is the home's, bug 106), or "the home's Google
 * Calendar Sam connected", with what tells it apart ("(work)") only when Sam connected two (calendarTools.js
 * whoseCalendar). A card kept before `app` was takes it from its account's title. `mine` is unknown (undefined) for an
 * app's script, which speaks to nobody.
 */
const calendarWords = ({ mine, account, app, connectedBy, tellApart }) => {
  if (mine !== false) return "your calendar, which the home shares";
  const named = app || (String(account || "").includes(": ") ? String(account).split(": ")[0] : "calendar");
  return `the home's ${named} ${connectedBy || "someone else in the home"} connected${tellApart ? ` (${tellApart})` : ""}`;
};
/** The words before "and …" in a card's question: the person's own calendar's ends in a clause, so it takes a comma. */
const beforeAnd = (args) => (args.mine === false ? calendarWords(args) : `${calendarWords(args)},`);
/** The same, for the person's rules: the person's calendar, or one someone else connected. */
const calendarFor = ({ mine, account }) => (mine === false ? `${account}, a calendar someone else connected` : "the person's calendar");
/**
 * The chat's event line after a calendar change, naming the calendar as its card did (calendarWords): "Added "Lunch" to
 * your calendar, which the home shares", or "Added "Lunch" to the home's Google Calendar Sam connected".
 */
const calendarLine = (args, [done, onYours, onTheirs], title) =>
  `${done} "${title}" ${args.mine === false ? onTheirs : onYours} ${calendarWords(args)}`;

// The bot's actions. Each write goes through approvals.decide() first: when the
// answer is "ask", the action is parked on a proceed / don't-proceed card instead of running.
export const ACTIONS = {
  // Calendar changes. One the person asked for in so many words ("invite ana@…", "take
  // it off") is theirs, so only their own approval rules can make it ask; one the bot thought of
  // asks when it reaches other people: guests, cancellations, answers to organisers. A calendar someone else in the home
  // connected (`mine` false) is used as freely as the person's own (D-111, 21 Dec 2026): the same rules decide, and its
  // card names it and who connected it.
  add_calendar_event: {
    reversible: (args) => args.personAsked || !args.attendees?.length,
    describe: (args) =>
      `add "${args.title}" at ${args.start} to ${calendarFor(args)}${args.attendees?.length ? `, inviting ${args.attendees.join(", ")}` : ""}`,
    question: (args) =>
      `Shall I add "${args.title}" (${args.start.replace("T", " ")}) to ${args.attendees?.length ? beforeAnd(args) : calendarWords(args)}` +
      `${args.attendees?.length ? ` and invite ${args.attendees.join(", ")}` : ""}?`,
    async run(context, args) {
      const { entry, app } = await calendarAccount(context, args.account);
      const guests = args.attendees || [];
      const event = await sendOrSimulate(
        context,
        guests.length ? calendarEffect("calendar invitation", `the invitation to "${args.title}" for ${guests.join(", ")}`, entry, { guests }) : null,
        () => CALENDARS[entry.pluginId].addCalendarEvent(entry.key, args),
        () => ({ title: args.title, start: args.start, end: args.end, timeZone: args.timeZone, guests: guests.map((email) => ({ email })) })
      );
      return calendarEvent(calendarLine(args, ["Added", "to", "to"], event.title), `Added "${event.title}" to ${entry.account}.`, event, app);
    }
  },
  change_calendar_event: {
    reversible: (args) => args.personAsked || (!args.guests && !args.attendees?.length),
    describe: (args) =>
      `change "${args.title}" on ${calendarFor(args)}${args.attendees?.length ? `, inviting ${args.attendees.join(", ")}` : ""}`,
    question: (args) => {
      const { title, start, attendees } = args;
      const changes = [
        start ? `move "${title}" to ${start.replace("T", " ")}` : `change "${title}"`,
        attendees?.length ? `invite ${attendees.join(", ")}` : ""
      ];
      return `Shall I ${changes.filter(Boolean).join(" and ")}${args.mine === false ? ` in ${calendarWords(args)}` : ""}?`;
    },
    async run(context, args) {
      const { entry, app } = await calendarAccount(context, args.account);
      const calendar = CALENDARS[entry.pluginId];
      const invited = args.attendees || [];
      const event = await sendOrSimulate(
        context,
        args.guests || invited.length
          ? calendarEffect("calendar update", `the change to "${args.title}" for its guests`, entry, { event: args.eventId, invited })
          : null,
        () => calendar.changeCalendarEvent(entry.key, args),
        // As the change would leave it, from the event as it is (a read) and what changes.
        async () => {
          const { eventId, calendarId, timeZone } = args;
          const current = await calendar.getCalendarEvent(entry.key, { eventId, calendarId, timeZone });
          const emails = [...new Set([...(current.attendees || []), ...invited])];
          return {
            title: args.title || current.title,
            start: args.start || current.start,
            end: args.end || current.end,
            timeZone,
            guests: emails.map((email) => ({ email }))
          };
        }
      );
      return calendarEvent(calendarLine(args, ["Changed", "on", "in"], event.title), `Changed "${event.title}" in ${entry.account}.`, event, app);
    }
  },
  delete_calendar_event: {
    reversible: (args) => args.personAsked,
    describe: (args) => `remove "${args.title}" from ${calendarFor(args)}${args.guests ? ", telling its guests it's cancelled" : ""}`,
    question: (args) =>
      `Shall I remove "${args.title}" (${String(args.start).slice(0, 16).replace("T", " ")}) from ${args.guests ? beforeAnd(args) : calendarWords(args)}` +
      `${args.guests ? " and tell its guests it's cancelled" : ""}?`,
    async run(context, args) {
      const { entry } = await calendarAccount(context, args.account);
      await sendOrSimulate(
        context,
        args.guests ? calendarEffect("calendar cancellation", `the cancellation of "${args.title}" for its guests`, entry, { event: args.eventId }) : null,
        () => CALENDARS[entry.pluginId].deleteCalendarEvent(entry.key, args)
      );
      const told = args.guests ? " Its guests were sent the calendar's cancellation, so it leaves their calendars too." : "";
      return {
        kind: "event",
        role: "system",
        body: { text: calendarLine(args, ["Removed", "from", "from"], args.title), detail: `Removed "${args.title}" from ${entry.account}.${told}` },
        result: { removed: true, guestsSentCancellation: Boolean(args.guests) }
      };
    }
  },
  answer_invitation: {
    reversible: (args) => args.personAsked,
    describe: (args) => `answer ${args.answer} to the invitation "${args.title}"${args.mine === false ? ` in ${calendarFor(args)}` : ""}`,
    question: (args) =>
      `Shall I ${args.answer === "maybe" ? "answer maybe to" : args.answer} the invitation "${args.title}"` +
      `${args.mine === false ? ` in ${calendarWords(args)}` : ""}?`,
    async run(context, args) {
      const { entry } = await calendarAccount(context, args.account);
      await sendOrSimulate(
        context,
        calendarEffect("invitation answer", `the answer "${args.answer}" to the invitation "${args.title}"`, entry, { event: args.eventId }),
        () => CALENDARS[entry.pluginId].answerInvitation(entry.key, args)
      );
      const said = { accept: "Accepted", decline: "Declined", maybe: "Answered maybe to" }[args.answer];
      return {
        kind: "event",
        role: "system",
        body: {
          text: `${said} the invitation: ${args.title}`,
          detail: `${said} "${args.title}" in ${entry.account}; the organiser is told.`
        }
      };
    }
  },
  // A comment goes out under the person's name, so it always asks first.
  github_comment: {
    reversible: () => false,
    describe: ({ repo, number }) => `comment on GitHub ${repo}#${number} as the person`,
    question: ({ repo, number, text }) =>
      `Shall I post this comment on ${repo}#${number}? "${text.length > 300 ? `${text.slice(0, 300)}…` : text}"`,
    async run(context, args) {
      const entry = await connectedKey(context, "github", "GitHub");
      const comment = await sendOrSimulate(
        context,
        { kind: "GitHub comment", summary: `the comment on ${args.repo}#${args.number}`, details: { account: entry.account, repo: args.repo, number: args.number } },
        () => github.addComment(entry.key, args.repo, args.number, args.text),
        // Where it would be: the issue or pull request's own page (GitHub sends either one there).
        () => ({ link: `https://github.com/${args.repo}/issues/${args.number}` })
      );
      return {
        kind: "event",
        role: "system",
        body: {
          text: `Commented on ${args.repo}#${args.number}`,
          detail: `Posted the comment on ${args.repo}#${args.number}: ${comment.link}`
        }
      };
    }
  },
  use_web_page: {
    reversible: () => false,
    describe: ({ instruction }) => `on a web page: ${instruction}`,
    question: ({ instruction }) => `Shall I go ahead and ${instruction}?`,
    // The computer is the chat's (D-112): the bot's seat there.
    async run({ computer, computerId }, { instruction, text = "", replace = false, file = "" }) {
      // The card held the computer awake on the page the step was asked for (D-187). One that slept since (the hold ends
      // after an hour) reopened its pages from their addresses, without what was typed: the step isn't run on that.
      if ((await computer.status(String(computerId)))?.state !== "awake") {
        return {
          kind: "event",
          role: "system",
          body: { text: `Didn't do it on the web page: the computer slept since, so the page isn't as it was. Ask for it again: ${instruction}` }
        };
      }
      // Text it types goes in exactly, as the step would have typed it (D-187).
      const result = await computer.act(String(computerId), instruction, text ? { text, replace } : file ? { file } : null);
      return {
        kind: "event",
        role: "system",
        body: { text: result.success ? `Done on the web page: ${instruction}` : `Couldn't do it on the web page: ${instruction}` }
      };
    }
  },
  // Routines can be paused, changed or deleted, so only a rule can make the bot ask first.
  create_routine: {
    reversible: () => true,
    describe: ({ name, schedule }) => `create a recurring routine "${name}" that runs ${schedule}`,
    question: ({ name, schedule }) => `Shall I set up "${name}" to run ${schedule}?`,
    async run({ work, call, chatBotId, userId }, args) {
      const nextRun = nextRunAt(args.cron, args.timezone);
      // A routine runs in the chat it was set up in, by its bot (D-36), as the person who set it up (R4). Its name is
      // the bot's own in the chat: one of the same name set up meanwhile (another card's yes) refuses this one.
      const made = await work.createRoutine({
        chatBotId: String(chatBotId),
        madeBy: String(userId),
        name: args.name,
        schedule: args.schedule,
        instructions: args.instructions,
        cron: args.cron,
        timezone: args.timezone,
        // A routine set up paused (a template's, before the person says yes) doesn't run yet.
        enabled: args.paused !== "true",
        nextRunAt: args.paused === "true" ? null : nextRun,
        once: args.once === "true"
      }, call);
      if (!made) {
        const text = `There's already a routine called "${args.name}" here, so this one wasn't set up.`;
        return { kind: "event", role: "system", body: { text, detail: `${text} Nothing was changed.` } };
      }
      return args.paused === "true" ? routineEvent("Created routine, paused", args, null) : routineEvent("Created routine", args, nextRun);
    }
  },
  update_routine: {
    reversible: () => true,
    describe: ({ routine }) => `change the routine "${routine}"`,
    question: ({ routine }) => `Shall I change "${routine}"?`,
    async run({ work, call, chatBotId, userId }, args) {
      const routine = await work.routineNamed(chatBotId, args.routine, call);
      if (!routine) return { kind: "event", role: "system", body: { text: `There's no routine called "${args.routine}" here now, so nothing was changed.` } };
      const refusal = routineChangeRefusal(routine, args, userId);
      if (refusal) return { kind: "event", role: "system", body: { text: refusal, detail: `${refusal} Nothing was changed.` } };
      const update = {};
      for (const field of ROUTINE_FIELDS) {
        if (args[field]) update[field] = args[field];
      }
      // Starting a paused routine, or pausing one, when the person says so. Starting it
      // starts its count of failures in a row again.
      if (args.running === "true" || args.running === "false") update.enabled = args.running === "true";
      if (update.enabled === true) update.failures = 0;
      const next = { ...routine, ...update };
      const enabled = update.enabled ?? routine.enabled;
      update.nextRunAt = enabled && next.cron ? nextRunAt(next.cron, next.timezone) : null;
      // A new name another of the bot's routines here has, in any case, is refused, as one set up with it is.
      if ((await work.changeRoutineOf(chatBotId, routine.id, update, call)) === false) {
        const text = `There's already a routine called "${args.name}" here, so "${routine.name}" keeps its name.`;
        return { kind: "event", role: "system", body: { text, detail: `${text} Nothing was changed.` } };
      }
      // Switched back on: "Started" for one set up paused that never ran, "Resumed" for one that ran before its pause.
      const said = update.enabled === true
        ? (routine.lastRunAt ? "Resumed routine" : "Started routine")
        : update.enabled === false ? "Paused routine" : "Updated routine";
      return routineEvent(said, next, update.nextRunAt);
    }
  },
  // The bot's own additions (D-98, D-95), only when the person in its chat asked: always on a card showing them now and
  // after, whatever the person's rules, and saved as the person who said yes, who must be allowed to change them.
  change_additions: {
    alwaysAsks: true,
    reversible: () => false,
    describe: () => "change the bot's own additions",
    question: () => "Shall I change my additions to this?",
    async run({ bots, call, botId, userId }, { before, additions }) {
      const bot = await bots.get(String(botId), call);
      const refused = (text) => ({ kind: "event", role: "system", body: { text, detail: `${text} Nothing was changed.` } });
      if (!mayChangeBot(bot.made_by, userId, call)) return refused(changeRefusal(bot.name));
      // The card shows what they were; a change made since (in Details, or another card, even one answered at the same
      // moment on another server) is never overwritten: the write holds only while they're still what the card showed.
      const changedMeanwhile = `${bot.name}'s additions changed after this card was made, so they were left as they are.`;
      if (String(bot.additions || "") !== String(before || "")) return refused(changedMeanwhile);
      const changed = await bots.update(bot.id, additionsChange(additions), { ...call, onlyIf: { additions: bot.additions } });
      if (!changed) return refused(changedMeanwhile);
      return {
        kind: "event",
        role: "system",
        body: {
          text: `Changed ${bot.name}'s additions`,
          detail: `Changed ${bot.name}'s additions as the card showed; they apply from the next reply.`
        }
      };
    }
  },
  // Something for the home's common knowledge (D-113), only when the person said yes on its card, whatever their rules:
  // written from the card itself (commonKnowledgeRepository.js addFromCard), as the person who said yes.
  share_common_knowledge: {
    alwaysAsks: true,
    reversible: () => true,
    describe: () => "tell every bot in the home",
    question: ({ text, home }) => `Shall I tell every bot in ${home || "the home"} that? "${text}"`,
    async run({ commonKnowledge, cardId, call }, { home }) {
      const added = await commonKnowledge.addFromCard(cardId, commonKnowledgeRefusal, call);
      if (added.refused) return { kind: "event", role: "system", body: { text: "Nothing was added", detail: `${added.refused} Nothing was added.` } };
      return {
        kind: "event",
        role: "system",
        body: {
          text: `Added to ${home || "the home"}'s common knowledge`,
          detail: `Every bot in ${home || "the home"} knows it from its next reply: "${added.entry.text}". ` +
            "It's in Settings, under Bots' common knowledge, where you and the home's owners and admins can remove it."
        }
      };
    }
  },
  // The rest of the mailbox: saved drafts, sorting, labels and forwarding (D-42).
  ...MAIL_ACTIONS,
  // The rest of the drive: making, changing, moving, copying, sharing and comments (D-42).
  ...DRIVE_ACTIONS,
  ...CONTACT_ACTIONS,
  // The rest of GitHub: issues, pull requests, reviews, branches, labels, releases, runs, discussions (D-42).
  ...GITHUB_ACTIONS,
  // A change in an app that hosts its own connection point (D-34).
  ...CONNECTOR_ACTIONS,
  // A sign-in code the person said yes to, for a page outside a sign-in's chain (D-77).
  ...SIGN_IN_CODE_ACTIONS,
  // The home's Sedna, changed as the person's own Sedna user (D-94).
  ...SEDNA_ACTIONS,
  // A file copied or moved to another place, only once its person said yes on its card (D-120).
  ...FILE_ACTIONS,
  // A room a bot proposed, started only once its person said yes on its card (D-122).
  ...ROOM_ACTIONS,
  // A bot archived, or knowledge added to one, only once its person said yes on its card (manage, hireTools.js).
  ...BOT_CARD_ACTIONS,
  // A one-to-one extension or a new field of the home's tables, only once its person said yes on its card (D-130).
  ...TABLE_ACTIONS,
  ...LAYER_ACTIONS,
  // A command one of the person's own rules stopped for their OK, run once they said yes on its card (D-311).
  ...COMMAND_ACTIONS,
  // More than 5 records of a table the home shares changed in one reply, or a list emptied (appTools.js): only once its
  // person said yes on a card listing them, even when they asked for exactly that (D-311). Nothing it lists was made
  // before, so its no changes nothing. Made as the bot that asked,
  // in the reach of everyone in the card's chat: one by one, as the bot would have (`changes`), or a CSV file as the
  // card counted it (`csv`), refused when the file changed since.
  change_many_records: {
    // A shared table's records are everyone's: no rule or Auto-review off lets many of them change unasked (D-311).
    alwaysAsks: true,
    reversible: () => false,
    describe: (args) => manyRecordsWords(args),
    question: (args) => `Shall I ${manyRecordsWords(args)}?${manyRecordsAfter(args)}`,
    async run({ apps, call, chatReaders, files, place }, args) {
      const ctx = { ...tableCtx(call, args.as), ...(chatReaders ? { chatReaders } : {}) };
      const name = args.tableName || args.table;
      const said = (text, detail, result = null) => ({ kind: "event", role: "system", body: { text, detail }, ...(result ? { result } : {}) });
      if (args.csv) {
        const { kind, path: wanted } = args.csv;
        const file = await files.store.existingFile(place, wanted).catch(() => null);
        const csv = file ? await readFile(file.real, "utf8") : null;
        if (csv === null || csvPrint(csv) !== args.csv.print) {
          return said(`Didn't change ${name}`, `${wanted} changed or went after the card was made, so nothing was changed in ${name}. Ask again.`);
        }
        const bulk = createBulkData({ apps, ctx: async () => ctx, call });
        const done = await (kind === "import" ? bulk.importCsv : bulk.changeCsv)({ table: args.table, csv, file: wanted.split("/").pop() });
        if (done.errors.length) {
          const why = done.errors.slice(0, 3).map((error) => `row ${error.row}: ${error.message}`).join("; ");
          return said(`Didn't change ${name}`, `Nothing was changed in ${name}, as a row was refused (${why}).`);
        }
        const text = kind === "import" ? `Added ${done.imported} records to ${name}` : `Changed ${done.changed + done.obsolete} records of ${name}`;
        return said(text, `${text}, as the card listed.`, done);
      }
      const refused = [];
      for (const change of args.changes) {
        try {
          if (change.obsolete) await apps.gate.markObsolete(ctx, args.table, change.id);
          else await apps.gate.update(ctx, args.table, change.id, change.values);
        } catch (error) {
          if (!refusal(error)) throw error;
          refused.push(`${change.title} (${error.message})`);
        }
      }
      const done = args.changes.length - refused.length;
      const text = `Changed ${done} record${done === 1 ? "" : "s"} of ${name}`;
      return said(text, `${text}, as the card listed.${refused.length ? ` Not changed: ${refused.join("; ")}` : ""}`);
    }
  }
};

// The tools that send or change something with a connected account without an action of their own: a draft card's
// mailbox (its Send sends from it) and the person's own drive's new document, bin and copy.
const CHANGES_WITHOUT_ACTION = new Set(["show_draft", "create_drive_document", "bin_drive_file", "save_to_drive"]);

/**
 * Whether a tool or action id (`tool` or `tool.action`, as the tools' `appFor` takes it) sends or changes something
 * with the account it uses: every action (ACTIONS, each a write) and the tools above; every other is a read. An
 * account its connector keeps for themselves is only theirs for these (connectedApps.js `connectedAccounts`).
 * @param {string} id
 */
export const changesAccount = (id) => Object.hasOwn(ACTIONS, id) || CHANGES_WITHOUT_ACTION.has(id);

/** What update_routine changes of a routine besides whether it runs. */
const ROUTINE_FIELDS = Object.freeze(["name", "schedule", "instructions", "cron", "timezone"]);

/**
 * Why the person may not make this change to a routine, or null (R4, D-112). A routine runs as the person who set it
 * up, so only they resume it or change it; anyone who can open its chat may pause it, as on its card
 * (chatRoutines.js). The same for a turn's update_routine and for a card answered later.
 * @param {{ name: string, madeBy?: string | number | null }} routine
 * @param {Record<string, string | undefined>} args update_routine's
 * @param {string | number | null | undefined} userId the person the turn works for
 */
export function routineChangeRefusal(routine, args, userId) {
  const pausing = args.running === "false" && !ROUTINE_FIELDS.some((field) => args[field]);
  if (pausing || (routine.madeBy != null && userId != null && String(routine.madeBy) === String(userId))) return null;
  return `Only the person who set up "${routine.name}" can resume or change it: it runs as them. Anyone in this chat can pause it.`;
}

/**
 * The centred event line shows the words and, after its icon, the name, with when it runs while it will (D-241: "Created
 * routine ⏱ Weekly chores rota · Every Monday around 9:00 (Europe/London)", the bot's own words for its schedule, which
 * carry the time zone); the model also gets the cron pattern and the next run.
 */
function routineEvent(text, routine, nextRun) {
  const when = nextRun ? describeRun(nextRun, routine.timezone) : "not scheduled";
  return {
    kind: "event",
    role: "system",
    body: {
      text,
      icon: "routine",
      name: nextRun && routine.schedule ? `${routine.name} · ${routine.schedule}` : routine.name,
      detail: `${text} "${routine.name}": ${routine.schedule} (cron ${routine.cron} in ${routine.timezone}); next run ${when}.`
    }
  };
}

export const APPROVAL_OPTIONS = ["Go ahead", "Don't do it"];
