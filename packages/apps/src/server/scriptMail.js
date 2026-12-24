import { NOT_ALLOWED } from "./scriptConnected.js";
import { hostWords, refused } from "./hostRefusal.js";

// The mail interface for apps' scripts (D-256): `mail.mailboxes()`, `mail.arrived(mailbox, position)`,
// `mail.read(mailbox, messageId)` and `mail.draft(mailbox, { to, cc, subject, text })`, one shape for the home's Gmail,
// Outlook, Email (any provider, over IMAP) and Sedna, as the run's person, through the app's connected apps
// (scriptConnected.js: what the app may use, the person's approval rules, a button's confirmations; a job only reads).
// Nothing of a mailbox is kept by the platform: `arrived` answers the position to ask from next, which the app keeps in
// its own records.

/** Each provider's Connect app. */
export const MAIL_PROVIDERS = Object.freeze({ Gmail: "gmail", Outlook: "outlook", Email: "email", Sedna: "sedna" });
/** The connected-app calls one run's mail may make: a look at every provider's mailboxes, and a few reads. */
const MAIL_CALLS = 10;
/** Gmail's labels that are a place mail is in, rather than a mark on it, besides the ones people make. */
const GMAIL_PLACES = new Set(["INBOX"]);
/**
 * One email address, as the bots' mail tools take one: no space, line break or other character a mail's header could
 * split on, so an address a script got from outside the home (a visitor's form, the mail it read) never adds a header of
 * its own (a Bcc) to the draft. A script's call never passes through those tools' own input checks.
 */
const ADDRESS = /^[^\s\p{Cc}@<>()[\]\\,;:"]+@[^\s\p{Cc}@<>()[\]\\,;:"]+\.[^\s\p{Cc}@<>()[\]\\,;:"]+$/u;

/** The answer of a tool, or its refusal thrown in its words. */
function answered(answer) {
  if (answer?.error) throw refused(String(answer.error));
  return answer;
}

/** A message as `arrived` lists it, from any provider. */
const listed = (message) => ({
  id: String(message.id),
  threadId: String(message.threadId || ""),
  from: String(message.from || ""),
  to: String(message.to || ""),
  subject: String(message.subject || ""),
  received: message.received || null,
  snippet: String(message.snippet || ""),
  unread: typeof message.unread === "boolean" ? message.unread : null
});

/** The provider and its Connect app a mailbox names, or a refusal saying what a mailbox is. */
function providerOf(mailbox) {
  // Its own names only: "toString" and the like are any object's, never a provider.
  const app = Object.hasOwn(MAIL_PROVIDERS, String(mailbox?.provider)) ? MAIL_PROVIDERS[mailbox.provider] : null;
  if (!app) throw refused(`a mailbox is one mail.mailboxes() gave: { provider: ${Object.keys(MAIL_PROVIDERS).join(", ")}, account, id }`);
  return app;
}

/**
 * @param {object} dependencies
 * @param {{ forRun: Function }} dependencies.connectedApps scriptConnected.js
 */
export function createScriptMail({ connectedApps }) {
  /**
   * One run's `mail` host functions.
   * @param {object} run
   * @param {object} run.ctx the run's
   * @param {object} run.limits the run's
   * @param {{ kind: string }} run.row the script's
   */
  function forRun({ ctx, limits, row }) {
    const connectedCall = connectedApps.forRun(ctx, { ...limits, connected: MAIL_CALLS }, row);
    const run = (app, action, input, account = "") => connectedCall("run", [app, action, input, account]);

    /** Every allowed provider's mailboxes; a provider that can't answer is a problem, never a failed run. */
    async function mailboxes() {
      const found = [];
      const problems = [];
      for (const [provider, app] of Object.entries(MAIL_PROVIDERS)) {
        try {
          if (app === "sedna") {
            const { result: teams = [] } = answered(await run(app, "sedna_lists.teams", {}));
            for (const team of teams) found.push({ provider, account: "", id: String(team.id), name: String(team.name || team.id) });
            continue;
          }
          const { mailboxes: accounts = [] } = answered(await run(app, "mail_account.labels", {}));
          for (const { account, labels = [] } of accounts) {
            for (const label of labels) {
              if (label.system && !GMAIL_PLACES.has(label.id)) continue;
              found.push({ provider, account: String(account), id: String(label.id), name: String(label.name || label.id) });
            }
          }
        } catch (error) {
          problems.push({ provider, problem: hostWords("mail", "mailboxes", error), notAllowed: error?.code === NOT_ALLOWED });
        }
      }
      return { mailboxes: found, problems };
    }

    /** What arrived in one mailbox after `position` (none: starts now), oldest first, with the position to keep. */
    async function arrived(mailbox, position = "") {
      const app = providerOf(mailbox);
      const read = app === "sedna"
        ? answered(await run(app, "sedna_messages.since", { position: String(position || ""), ...(mailbox.id ? { team: String(mailbox.id) } : {}) })).result
        : answered(await run(app, "mail_account.arrived", { mailbox: String(mailbox.id || ""), position: String(position || "") }, String(mailbox.account || "")));
      return {
        messages: (read.messages || []).map(listed),
        position: String(read.position || ""),
        more: Boolean(read.more),
        ...(read.expired ? { expired: true } : {})
      };
    }

    /** One message, by its id from `arrived`, as text. */
    async function read(mailbox, messageId) {
      const app = providerOf(mailbox);
      const email = app === "sedna"
        ? answered(await run(app, "sedna_messages.read", { id: String(messageId) })).result
        : answered(await run(app, "read_email", { id: String(messageId) }, String(mailbox.account || "")));
      return {
        id: String(email.id ?? messageId),
        from: String(email.from || ""),
        to: String(email.to || ""),
        cc: String(email.cc || ""),
        subject: String(email.subject || ""),
        date: email.date || email.received || null,
        text: String(email.text || "")
      };
    }

    /** A saved draft in the mailbox, through the person's approval rules (a button only); never sent. */
    async function draft(mailbox, { to = [], cc = [], subject = "", text = "" } = {}) {
      const app = providerOf(mailbox);
      const list = (value) => (Array.isArray(value) ? value : String(value || "").split(",")).map((entry) => String(entry).trim()).filter(Boolean);
      if (!list(to).length) throw refused("a draft names who it's to: { to: [addresses], subject, text }");
      const odd = [...list(to), ...list(cc)].find((address) => !ADDRESS.test(address));
      if (odd !== undefined) {
        throw refused(`a draft's to and cc are email addresses, such as kim@example.com: ${JSON.stringify(odd.slice(0, 200))} isn't one`);
      }
      if (app === "sedna") {
        const team = mailbox.id ? { team: String(mailbox.id) } : {};
        return run(app, "sedna_mail.save_draft", { to: list(to).join(", "), cc: list(cc).join(", "), subject: String(subject), text: String(text), ...team });
      }
      return run(app, "mail_drafts.create", { to: list(to), cc: list(cc), subject: String(subject), text: String(text) }, String(mailbox.account || ""));
    }

    return async (name, args) => {
      const [first, second] = args;
      if (name === "mailboxes") return mailboxes();
      if (name === "arrived") return arrived(first, second);
      if (name === "read") return read(first, second);
      if (name === "draft") return draft(first, second);
      throw refused(`mail.${name} isn't available here`);
    };
  }

  return Object.freeze({ forRun });
}
