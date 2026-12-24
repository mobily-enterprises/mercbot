import { readFile } from "node:fs/promises";
import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { eventMessage } from "./eventMessage.js";
import { ConnectedAppError, connectedKey, connectedKeys, sendOrSimulate, whoseAccounts } from "./connectedApps.js";
import * as google from "./googleApps.js";
import * as imap from "./imapApps.js";
import * as microsoft from "./microsoftApps.js";
import { hiddenInEmail } from "./signInSecrets.js";
import { inputOnce } from "./toolInputs.js";
import { addressesIn } from "./personWords.js";

// The rest of the person's mailbox (D-42), beyond searching, reading and the draft card:
// who the account is, its labels (Outlook's folders) and filters, drafts saved in the mailbox,
// sorting mail, labels themselves, and forwarding. Each action is its own switch in Connect apps
// ("mail_drafts.send"); a tool offers only the actions still on. Changes go through approvals
// like every other write, and each leaves an event line saying what changed. Sending a draft and
// forwarding go out only in a live copy; a test copy logs them (D-69).
// An Email account (any provider, plan item 14) answers as Gmail and Outlook do, over IMAP and SMTP.
export const MAIL = { gmail: google, outlook: microsoft, email: imap };

// An app's draft carries files of its records (D-140): read through the data gate as the person, 3 at most, 3 MB each,
// and in a chat with everyone who can open it, so a private table's file goes only where they all may read it (D-112).
export const ATTACH_MAX = 3;
const ATTACH_BYTES = 3 * 1024 * 1024;
async function recordAttachments({ apps, call, userId, chatReaders = null }, refs = []) {
  const ctx = {
    options: call,
    actor: { type: "person", id: String(userId ?? ""), name: "" },
    via: { kind: "script" },
    ...(chatReaders ? { chatReaders } : {})
  };
  const files = [];
  for (const ref of refs.slice(0, ATTACH_MAX)) {
    const file = await apps.gate.recordFile(ctx, ref.table, ref.id, ref.field);
    if (file.size > ATTACH_BYTES) throw new ConnectedAppError(`${file.name} is over 3 MB, too big to attach to an email draft.`);
    files.push({ name: file.name, type: file.type, data: await readFile(file.real) });
  }
  return files;
}
const withFiles = (args) => (args.attach?.length ? ` with ${args.attach.length === 1 ? "a file" : `${args.attach.length} files`}` : "");

// An action's run sends or changes with the mailbox it finds (`changes`, as the run's context says, and `writer`, whom it's
// for): one its connector keeps for themselves since the card was made is refused at the yes (connectedApps.js).
const mailbox = ({ integrations, reach, call, skip, script = false, changes = false, writer }, account) =>
  connectedKey({ integrations, reach, call, skip, script, changes, writer }, Object.keys(MAIL), "email", account);

/** Why an app's script's forward of an email with a sign-in code or link was refused, in its own words (2026-12-06). */
const SCRIPT_NEVER_FORWARDS = "That email holds a sign-in code or link, and an app's script never forwards one, so it wasn't forwarded.";

/**
 * Whether an email may be forwarded for the person asking (the Blueprint, D-111): from a mailbox someone else in the
 * home connected, one holding a sign-in code or link never goes on, as no bot of theirs sees one there; their own does.
 * An app's script (`script`), to which no mailbox is the person's own (connectedApps.js), never forwards one, and is
 * told so in its own words.
 * @param {{ mine: boolean, key: object, pluginId: string }} entry the mailbox, as connectedKey answers it
 * @param {string} id the email's
 * @param {boolean} [script] an app's script's call
 */
async function forwardable(entry, id, script = false) {
  if (entry.mine) return;
  if (!hiddenInEmail(await MAIL[entry.pluginId].readEmail(entry.key, id)).signInHidden) return;
  if (script) throw new ConnectedAppError(SCRIPT_NEVER_FORWARDS, { person: SCRIPT_NEVER_FORWARDS });
  throw new ConnectedAppError(
    "That email holds a sign-in code or link, and someone else in the home connected its mailbox, so it isn't forwarded: " +
      "only their own bots pass those on. Say so plainly in one line; don't try to send it another way.",
    { person: "That email holds a sign-in code or link, and someone else in the home connected its mailbox, so it wasn't forwarded." }
  );
}
const emails = (count) => (count === 1 ? "an email" : `${count} emails`);

/**
 * How a card and an event line name a draft: the subject the change gives it, else its own as the turn read it
 * (`shownSubject`, with a sign-in code hidden in a mailbox someone else connected), which is only shown, never written.
 */
const draftTitle = (args) => (args.subject ?? args.shownSubject) || "(no subject)";
/** The most drafts a list shows. */
const DRAFTS_SHOWN = 20;

const DRAFT_ACTIONS = {
  create: { reversible: () => true, verb: "Saved a draft", ask: "save this draft" },
  update: { reversible: () => true, verb: "Updated the draft", ask: "update the draft" },
  delete: { reversible: (args) => args.personAsked, verb: "Deleted the draft", ask: "delete the draft" },
  // Asked by the person only when their words name every one the draft goes to (its own recipients, as read: botTools.js
  // turnSays), as a forward is: a draft the bot saved in this turn can be to anyone.
  send: {
    reversible: (args) => args.personAsked,
    named: (args) => [...addressesIn(args.to), ...addressesIn(args.cc)],
    verb: "Sent the draft",
    ask: "send the draft"
  }
};

// What each way of sorting mail is called, done and undone.
const SORTING = {
  archive: ["Archived", "Moved back to the inbox"],
  bin: ["Moved to the bin", "Taken out of the bin"],
  spam: ["Marked as spam", "Marked as not spam"],
  mark_read: ["Marked as read", "Marked as unread"],
  star: ["Starred", "Unstarred"],
  label: ["Labelled", "Took the label off"],
  move: ["Moved", "Moved back to the inbox"]
};
// What a card asks to do to `n` emails (`label`: the label or folder, as its owner wrote it), done and undone.
const ASKED = {
  archive: [(n) => `archive ${n}`, (n) => `move ${n} back to the inbox`],
  bin: [(n) => `move ${n} to the bin`, (n) => `take ${n} out of the bin`],
  spam: [(n) => `mark ${n} as spam`, (n) => `mark ${n} as not spam`],
  mark_read: [(n) => `mark ${n} as read`, (n) => `mark ${n} as unread`],
  star: [(n) => `star ${n}`, (n) => `unstar ${n}`],
  label: [(n, label) => `label ${n} ${label}`, (n, label) => `take the label ${label} off ${n}`],
  move: [(n, label) => `move ${n} to ${label}`, (n) => `move ${n} back to the inbox`]
};
/** The search words a sort by them matched its emails with, as a card and an event line say them. */
const matchingWords = ({ matching }) => (matching ? ` (those matching "${matching}")` : "");
const sortQuestion = (args) => `Shall I ${ASKED[args.action][args.undo ? 1 : 0](emails(args.ids.length), args.label)}${matchingWords(args)}?`;
// The most emails one sort by search words takes: the newest that many matches (organise_email's query), unless the
// mailbox's app takes fewer for the action in one go (its sortMost: Gmail's bin).
const SORT_MOST = 100;
// The most emails one sort by ids takes: those a search showed. An undo by ids takes as many as a sort by words answered.
const IDS_MOST = 25;
const sortedNewest = (most) => `More emails match than the newest ${most} sorted now: sort again to reach the rest (an archive's or a move's words find only what's still in the inbox; for others narrow the words with before: or older_than:).`;
// The same, while the sort waits for the person's OK on its card: nothing is sorted yet, and the same words would find
// the same emails.
const waitingNewest = (most) => `More emails match than these ${most}: say so, and that the rest can be sorted once they've answered this card (sorting again now would ask about the same emails).`;
const sorted = ({ action, undo, label }) => {
  const [done, undone] = SORTING[action];
  if (undo) return action === "label" ? `${undone} ${label}` : undone;
  return action === "label" ? `${done} ${label}` : action === "move" ? `${done} to ${label}` : done;
};

const LABEL_ACTIONS = {
  create: { reversible: () => true },
  rename: { reversible: () => true },
  delete: { reversible: (args) => args.personAsked }
};

export const MAIL_ACTIONS = {
  ...Object.fromEntries(
    Object.entries(DRAFT_ACTIONS).map(([name, spec]) => [
      `mail_drafts.${name}`,
      {
        reversible: spec.reversible,
        ...(spec.named ? { named: spec.named } : {}),
        describe: (args) =>
          `${spec.ask} "${draftTitle(args)}"${args.to?.length ? ` to ${args.to.join(", ")}` : ""}${withFiles(args)} in the person's mailbox`,
        question: (args) => `Shall I ${spec.ask} "${draftTitle(args)}"${args.to?.length ? ` to ${args.to.join(", ")}` : ""}${withFiles(args)}?`,
        async run(context, args) {
          const entry = await mailbox(context, args.account);
          const app = MAIL[entry.pluginId];
          const subject = draftTitle(args);
          const send = () => sendOrSimulate(
            context,
            {
              kind: "email",
              summary: `the draft "${subject}" from ${entry.account}${args.to?.length ? ` to ${args.to.join(", ")}` : ""}`,
              details: { from: entry.account, draft: args.id, to: args.to || [] }
            },
            () => app.sendDraft(entry.key, args.id)
          );
          const attachments = ["create", "update"].includes(name) ? await recordAttachments(context, args.attach) : [];
          const done =
            name === "create"
              ? await app.createDraft(entry.key, { ...args, attachments })
              : name === "update"
                ? await app.updateDraft(entry.key, args.id, { ...args, attachments })
                : name === "delete"
                  ? await app.deleteDraft(entry.key, args.id)
                  : await send();
          const id = done?.id ? ` ${name === "send" ? "Sent message" : "Draft"} id ${done.id}.` : "";
          // The subject a change answers, as a bot may read it from this mailbox: from one someone else connected, with
          // any code hidden (D-111).
          const result = done?.subject !== undefined && !entry.mine
            ? { ...done, subject: hiddenInEmail({ subject: done.subject }).subject }
            : done;
          return eventMessage(
            `${spec.verb}: ${subject}`,
            `${spec.verb} "${subject}" in ${entry.account}${name === "send" && args.to?.length ? `, to ${args.to.join(", ")}` : ""}.${id}`,
            result || {}
          );
        }
      }
    ])
  ),
  ...Object.fromEntries(
    Object.keys(SORTING).map((name) => [
      `organise_email.${name}`,
      {
        reversible: () => true,
        describe: (args) => `${sorted(args).toLowerCase()}: ${emails(args.ids.length)} in the person's mailbox${matchingWords(args)}`,
        question: sortQuestion,
        async run(context, args) {
          const entry = await mailbox(context, args.account);
          const app = MAIL[entry.pluginId];
          // Each app sorts them together (Gmail's batchModify and batch, Graph's $batch, IMAP's ranges), never a request
          // for each; a move gives a message a new id, which is answered.
          const { ids } = await app.organiseEmails(entry.key, args.ids, args);
          // A sort by search words says them, as its card does, so a sort that went ahead without one still says which.
          const said = `${sorted(args)}: ${emails(ids.length)}${matchingWords(args)}`;
          return eventMessage(
            said,
            `${said} in ${entry.account}. Their ids now: ${ids.join(", ")}.`,
            { ids }
          );
        }
      }
    ])
  ),
  ...Object.fromEntries(
    Object.entries(LABEL_ACTIONS).map(([name, spec]) => [
      `mail_labels.${name}`,
      {
        reversible: spec.reversible,
        describe: ({ name: label, newName }) => `${name} the mail label "${label}"${newName ? ` as "${newName}"` : ""}`,
        question: ({ name: label, newName }) => `Shall I ${name} the label "${label}"${newName ? ` to "${newName}"` : ""}?`,
        async run(context, args) {
          const entry = await mailbox(context, args.account);
          const app = MAIL[entry.pluginId];
          if (name === "create") {
            await app.createLabel(entry.key, args.name);
          } else if (name === "rename") {
            await app.renameLabel(entry.key, args.name, args.newName);
          } else {
            await app.deleteLabel(entry.key, args.name);
          }
          const text = {
            create: `Made the label ${args.name}`,
            rename: `Renamed the label ${args.name} to ${args.newName}`,
            delete: `Deleted the label ${args.name}`
          }[name];
          const kept =
            name === "delete"
              ? { outlook: " The folder and its mail went to Deleted Items.", email: " It was empty, so no email went with it." }[entry.pluginId] ||
                " Its emails keep everything but the label."
              : "";
          return eventMessage(text, `${text} in ${entry.account}.${kept}`, {});
        }
      }
    ])
  ),
  forward_email: {
    reversible: (args) => args.personAsked,
    // Asked by the person only when their words name every address it goes to (botTools.js turnSays).
    named: (args) => addressesIn(args.to),
    describe: ({ to }) => `forward an email to ${to.join(", ")} as the person`,
    question: ({ to, note }) =>
      `Shall I forward this email to ` +
      `${to.join(", ")}${note ? ` with the note "${note.length > 200 ? `${note.slice(0, 200)}…` : note}"` : ""}?`,
    async run(context, args) {
      const entry = await mailbox(context, args.account);
      const app = MAIL[entry.pluginId];
      await forwardable(entry, args.id, Boolean(context.script));
      const sent = await sendOrSimulate(
        context,
        {
          kind: "email",
          summary: `the forward of an email from ${entry.account} to ${args.to.join(", ")}`,
          details: { from: entry.account, email: args.id, to: args.to }
        },
        () => app.forwardEmail(entry.key, args.id, args),
        // The email it would forward, read as a real forward reads it.
        async () => ({ subject: (await app.readEmail(entry.key, args.id)).subject })
      );
      const left = sent.attachmentsLeftOut ? " Its attachments weren't included." : "";
      // The subject as a bot may read it from this mailbox: from one someone else connected, with any code hidden.
      const subject = entry.mine ? sent.subject : hiddenInEmail({ subject: sent.subject }).subject;
      return eventMessage(
        `Forwarded: ${subject}`,
        `Forwarded "${subject}" from ${entry.account} to ${args.to.join(", ")}.${left}`,
        { ...sent, subject }
      );
    }
  }
};

// The ids a reply must have called before it may say mail was changed or sent.
export const MAIL_CHANGES = Object.keys(MAIL_ACTIONS);

/**
 * The mail tools, given what they share with the other connected-account tools in accountTools.
 * @param {object} shared
 * @param {import("./types.js").AppFor} shared.appFor
 * @param {import("./types.js").AttemptAction} shared.attempt
 * @param {string[]} shared.removed
 * @param {import("./types.js").ToolFailure} shared.failed
 * @param {import("./types.js").AccountField} shared.account
 * @param {import("zod").ZodType} shared.statusLine
 * @param {import("zod").ZodType} shared.personAsked
 * @param {(text: string) => string} shared.untrustedMail a sender's words, marked as information for the bot
 */
export function buildMailTools({ appFor, attempt, removed, failed, account, statusLine, personAsked, untrustedMail }) {
  const tools = {};
  /** The actions of a grouped tool that are still on somewhere. */
  const on = (toolId, names) => names.filter((name) => !removed.includes(`${toolId}.${name}`));
  const recipients = z.array(z.string().email()).max(20);

  const infoActions = on("mail_account", ["whoami", "labels", "filters", "arrived"]);
  if (infoActions.length) {
    /** What arrived in one mailbox since a position (the mail interface, D-256), for a bot or an app's script. */
    async function arrived({ account: wanted, mailbox, position }) {
      const access = appFor("mail_account.arrived");
      const entry = await connectedKey(access, Object.keys(MAIL), "email", wanted);
      const whose = await whoseAccounts(access, [entry]);
      const read = await MAIL[entry.pluginId].mailArrived(entry.key, { ...(mailbox ? { mailbox } : {}), position: position || "" });
      const messages = read.messages.map((message) => {
        // Sign-in codes and links only from mailboxes the person whose turn it is connected (D-111).
        const shown = entry.mine ? message : hiddenInEmail(message);
        return { ...shown, from: untrustedMail(shown.from), subject: untrustedMail(shown.subject), snippet: untrustedMail(shown.snippet) };
      });
      return { account: entry.account, ...whose.get(entry.id), ...read, messages };
    }
    async function mailAccount({ action, account: wanted, mailbox, position }) {
      try {
        if (action === "arrived") return await arrived({ account: wanted, mailbox, position });
        const call = { whoami: "mailAccount", labels: "mailLabels", filters: "mailFilters" }[action];
        const access = appFor(`mail_account.${action}`);
        const accounts = await connectedKeys(access, Object.keys(MAIL), "email", wanted);
        const whose = await whoseAccounts(access, accounts);
        // Outlook's folders come as `{ labels, more }`, `more` saying when there are more than it lists (microsoftApps.js).
        const answered = (answer) => (action === "labels" && !Array.isArray(answer) ? answer : { [action]: answer });
        return {
          mailboxes: await Promise.all(
            accounts.map(async (entry) => ({
              account: entry.account,
              ...whose.get(entry.id),
              ...answered(await MAIL[entry.pluginId][call](entry.key))
            }))
          )
        };
      } catch (error) {
        return failed(error);
      }
    }
    tools.mailAccount = createTool(
      Object.freeze({
        id: "mail_account",
        description:
          "About the home's connected mailboxes (every one unless you name one): whoami gives the address and the addresses it can send as; labels lists its labels (Outlook: folders) with their ids; filters lists Gmail's filters; " +
          "arrived gives what came into one mailbox since a position it answered before (none: starts now), oldest first, with the position to ask from next.",
        inputSchema: inputOnce(`mail_account:${infoActions}`, [account, statusLine, personAsked], () => z.object({
          action: z.enum(infoActions),
          account: account("One mailbox, by address or label; leave out for all"),
          mailbox: z.string().max(200).optional().describe("arrived: a label's or folder's id from labels; the inbox when left out"),
          position: z.string().max(4000).optional().describe("arrived: the position its last answer gave")
        })),
        execute: (input, options) => mailAccount(input, options)
      })
    );
  }

  const draftActions = on("mail_drafts", ["list", "read", "create", "update", "delete", "send"]);
  if (draftActions.length) {
    async function mailDrafts({ action, acknowledgement, account: wanted, ...input }) {
      try {
        const entry = await connectedKey(appFor(`mail_drafts.${action}`), Object.keys(MAIL), "email", wanted);
        const app = MAIL[entry.pluginId];
        // Sign-in codes and links only from mailboxes the person whose turn it is connected (D-111).
        const hide = (draft) => (entry.mine ? draft : hiddenInEmail(draft));
        if (action === "list") {
          // One past the most shown says whether the mailbox has more, which the bot is told rather than calling these all.
          const drafts = await app.listDrafts(entry.key, DRAFTS_SHOWN + 1);
          return {
            account: entry.account,
            drafts: drafts.slice(0, DRAFTS_SHOWN).map(hide),
            ...(drafts.length > DRAFTS_SHOWN ? { more: `This mailbox has more drafts than these ${DRAFTS_SHOWN}: say so, and that the others are in its own Drafts folder.` } : {})
          };
        }
        if (action !== "create" && !input.id) return { error: "Give the draft's id; list shows them." };
        if (action === "read") return { account: entry.account, draft: hide(await app.readDraft(entry.key, input.id)) };
        // A draft's own subject and recipients name it on the card and in the event line, as this turn may read them: its
        // subject only shown (draftTitle), never written back, so a change keeps the draft's own unless it gives one.
        const known = action === "create" ? {} : hide(await app.readDraft(entry.key, input.id));
        const split = (value) => String(value || "").split(",").map((part) => part.trim()).filter(Boolean);
        // A send or a delete takes the draft as it is: whom it goes to is its own, never what the model says.
        const asItIs = action === "send" || action === "delete";
        const args = {
          ...input,
          ...(input.subject === undefined && known.subject ? { shownSubject: known.subject } : {}),
          to: asItIs ? split(known.to) : input.to || split(known.to),
          ...(asItIs ? { cc: split(known.cc) } : {}),
          account: entry.account,
          personAsked: Boolean(input.personAsked)
        };
        return await attempt(`mail_drafts.${action}`, args, acknowledgement);
      } catch (error) {
        return failed(error);
      }
    }
    tools.mailDrafts = createTool(
      Object.freeze({
        id: "mail_drafts",
        description:
          "Drafts saved in the person's mailbox itself (Gmail or Outlook's Drafts), not the draft card in this chat: list, read, create, update (only what you give changes), delete, or send one. To write something for the person to check and send, use show_draft instead; use these when they ask about the drafts in their mailbox. Sending or deleting needs the person to have asked for exactly that.",
        inputSchema: inputOnce(`mail_drafts:${draftActions}`, [account, statusLine, personAsked], () => z.object({
          action: z.enum(draftActions),
          acknowledgement: statusLine,
          account: account("The mailbox, by address or label; needed when several are connected"),
          id: z.string().max(500).optional().describe("The draft's id, from list (for read, update, delete, send)"),
          to: recipients.optional().describe("Recipients' email addresses"),
          cc: recipients.optional(),
          subject: z.string().max(300).optional(),
          text: z.string().max(20000).optional().describe("The whole message text, plain"),
          personAsked
        })),
        execute: (input, options) => mailDrafts(input, options)
      })
    );
  }

  const sortActions = on("organise_email", Object.keys(SORTING));
  if (sortActions.length) {
    async function organiseEmail({ action, acknowledgement, ids, query, undo, label, account: wanted }) {
      try {
        if ((action === "label" || action === "move") && !label && !(action === "move" && undo)) {
          return { error: "Say which label or folder in label." };
        }
        if (Boolean(ids?.length) === Boolean(query)) {
          return { error: "Give either ids (from search_email) or query (search words matching every email to sort), not both." };
        }
        if (ids?.length > IDS_MOST && !undo) {
          return { error: `Sort at most ${IDS_MOST} emails by ids; to sort more, sort them by query (search_email's words). An undo takes up to ${SORT_MOST}.` };
        }
        const entry = await connectedKey(appFor(`organise_email.${action}`), Object.keys(MAIL), "email", wanted);
        // An undo by ids takes back what a sort by words did, as many as its app takes in one go (sortMost: Gmail's bin 50).
        const undoMost = MAIL[entry.pluginId].sortMost(action) ?? SORT_MOST;
        if (ids?.length > undoMost) return { error: `Undo at most ${undoMost} emails at a time here: give the rest in another call.` };
        if (!query) {
          return await attempt(`organise_email.${action}`, { action, ids, undo: Boolean(undo), label, account: entry.account }, acknowledgement);
        }
        // Sorting by search words: the matches' ids listed in one request (ids only, never each one read), then sorted
        // together as ids are, so a tidy costs a request or two of the account's Request pace (D-96) however many emails
        // it sorts. It takes only the emails it would change, so its undo changes back only those: archiving or moving
        // what's still in the inbox (never bringing in archived mail), marking read what's still unread (never marking
        // unread what the person had read). Every mail provider reads in: and is:unread; a provider adds its own words for
        // the rest where it has them (unsortedWords: Gmail's not starred, not labelled).
        const leavesInbox = (action === "archive" || action === "move") && !undo && !/(^|\s)in:/iu.test(query);
        const readsUnread = action === "mark_read" && !undo && !/(^|\s)is:(?:un)?read\b/iu.test(query);
        const matching = [
          query,
          leavesInbox && "in:inbox",
          readsUnread && "is:unread",
          !undo && MAIL[entry.pluginId].unsortedWords(action, label)
        ].filter(Boolean).join(" ");
        const most = MAIL[entry.pluginId].sortMost(action) ?? SORT_MOST;
        const found = await MAIL[entry.pluginId].emailIds(entry.key, matching, most);
        if (!found.ids.length) return { sorted: 0, note: `No email in ${entry.account} matches ${matching}: nothing was sorted.` };
        const answer = await attempt(
          `organise_email.${action}`,
          { action, ids: found.ids, matching, undo: Boolean(undo), label, account: entry.account },
          acknowledgement
        );
        if (!found.more) return answer;
        return { ...answer, more: answer.status === "waiting_for_approval" ? waitingNewest(most) : sortedNewest(most) };
      } catch (error) {
        return failed(error);
      }
    }
    tools.organiseEmail = createTool(
      Object.freeze({
        id: "organise_email",
        description:
          "Sort emails in a connected mailbox, by the ids search_email gave, or every email matching query (search_email's words, the newest 100 at a time, 50 for Gmail's bin: to tidy many, look with search_email, then sort by the words rather than id by id): archive (only what's still in the inbox: find it with in:inbox), bin (to the bin), spam, mark_read, star (Outlook: flag), label (Gmail label; Outlook category), move (to a label or folder by name). With undo, the reverse: back to the inbox, out of the bin, not spam, unread, unstarred, label off. All of these can be undone: undo by the ids the sort answered, never by its words, which may find mail it didn't change.",
        inputSchema: inputOnce(`organise_email:${sortActions}`, [account, statusLine, personAsked], () => z.object({
          action: z.enum(sortActions),
          acknowledgement: statusLine,
          ids: z.array(z.string().min(5).max(500)).min(1).max(SORT_MOST).optional()
            .describe(`From search_email, ${IDS_MOST} at most; with undo, up to ${SORT_MOST}: the ids a sort answered, to take it back`),
          query: z.string().min(1).max(500).optional().describe("Instead of ids: search_email's words; every email they match is sorted"),
          undo: z.boolean().optional(),
          label: z.string().max(200).optional().describe("For label and move: the label's or folder's name"),
          account: account("The mailbox the emails are in, by address or label; needed when several are connected")
        })),
        execute: (input, options) => organiseEmail(input, options)
      })
    );
  }

  const labelActions = on("mail_labels", Object.keys(LABEL_ACTIONS));
  if (labelActions.length) {
    async function mailLabels({ action, acknowledgement, account: wanted, ...input }) {
      try {
        if (action === "rename" && !input.newName) return { error: "Give the new name in newName." };
        const entry = await connectedKey(appFor(`mail_labels.${action}`), Object.keys(MAIL), "email", wanted);
        return await attempt(
          `mail_labels.${action}`,
          { ...input, account: entry.account, personAsked: Boolean(input.personAsked) },
          acknowledgement
        );
      } catch (error) {
        return failed(error);
      }
    }
    tools.mailLabels = createTool(
      Object.freeze({
        id: "mail_labels",
        description:
          "Make, rename or delete a label in a connected mailbox (Outlook: a folder). Deleting needs the person to have asked for exactly that.",
        inputSchema: inputOnce(`mail_labels:${labelActions}`, [account, statusLine, personAsked], () => z.object({
          action: z.enum(labelActions),
          acknowledgement: statusLine,
          name: z.string().min(1).max(200).describe("The label's name (for rename and delete, its current name)"),
          newName: z.string().min(1).max(200).optional().describe("For rename"),
          account: account("The mailbox, by address or label; needed when several are connected"),
          personAsked
        })),
        execute: (input, options) => mailLabels(input, options)
      })
    );
  }

  async function forwardEmail({ acknowledgement, account: wanted, ...input }) {
    try {
      const access = appFor("forward_email");
      const entry = await connectedKey(access, Object.keys(MAIL), "email", wanted);
      await forwardable(entry, input.id, Boolean(access.script));
      const args = { ...input, account: entry.account, personAsked: Boolean(input.personAsked) };
      return await attempt("forward_email", args, acknowledgement);
    } catch (error) {
      return failed(error);
    }
  }
  tools.forwardEmail = createTool(
    Object.freeze({
      id: "forward_email",
      description:
        "Forward an email from a connected mailbox, by the id search_email gave, to other addresses with a short note from the person. It goes out as the person, so it needs them to have asked for exactly this, recipients included.",
      inputSchema: inputOnce("forward_email", [account, statusLine, personAsked], () => z.object({
        acknowledgement: statusLine,
        id: z.string().min(5).max(500),
        to: recipients.min(1),
        note: z.string().max(4000).optional().describe("A short note above the forwarded email, in the person's voice"),
        account: account("The mailbox it's in, by address or label; needed when several are connected"),
        personAsked
      })),
      execute: (input, options) => forwardEmail(input, options)
    })
  );

  return tools;
}
