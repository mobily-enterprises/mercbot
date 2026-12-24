import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { CONTACT_WORDS, connectedAccounts, connectedKey, markedForBot } from "./connectedApps.js";
import { eventMessage } from "./eventMessage.js";
import { inputOnce } from "./toolInputs.js";
import * as carddav from "./carddavApps.js";
import * as google from "./googleApps.js";
import * as microsoft from "./microsoftApps.js";

// Changing the person's connected contacts (D-253): a contact's details changed, a contact added to an address book,
// one removed, each its own switch in Connect apps ("contact_change.remove") and each through approvals, with an event
// line. The contacts layer writes a linked contact's change through them, so an app or a bot changing the home's
// contacts changes Google's or Outlook's too; a bot may also use them for the person's own address book. Nothing goes to
// anyone else, so a test copy makes them too. Only the fields the layer keeps (first email, phone, organisation,
// address) change; the rest the person keeps there stays.
const CONTACT_APPS = { "google-contacts": google, outlook: microsoft, carddav };
const NAME = "contacts";

const who = (args) => args.changes?.name || [args.changes?.firstName, args.changes?.lastName].filter(Boolean).join(" ") || args.contact || "a contact";
const CHANGES = {
  change: {
    reversible: (args) => args.personAsked,
    named: () => [],
    say: (args) => `change ${who(args)}'s details`,
    run: (app, key, args) => app.updateContact(key, args),
    done: (args) => `Changed ${who(args)}'s details`
  },
  add: {
    reversible: () => true,
    say: (args) => `add ${who(args)}`,
    run: (app, key, args) => app.createContact(key, args),
    done: (args) => `Added ${who(args)}`
  },
  remove: {
    reversible: (args) => args.personAsked,
    named: () => [],
    say: (args) => `remove ${who(args)}`,
    run: (app, key, args) => app.deleteContact(key, args),
    done: (args) => `Removed ${who(args)}`
  }
};

// A change or removal is never the person's own ask by the model's word alone (botTools.js turnSays): `contactId` is what
// changes, and `contact`, its name for the card, is the model's to write, so the person's words can't be checked against
// it; it asks on its card unless a rule allows it.
export const CONTACT_ACTIONS = Object.fromEntries(Object.entries(CHANGES).map(([name, spec]) => [`contact_change.${name}`, {
  reversible: spec.reversible,
  ...(spec.named ? { named: spec.named } : {}),
  describe: (args) => `${spec.say(args)} in the person's contacts`,
  question: (args) => `Shall I ${spec.say(args)} in your contacts?`,
  async run(context, args) {
    const entry = await connectedKey(context, Object.keys(CONTACT_APPS), NAME, args.account);
    // The contact as its app keeps it, its words partly set outside the home (their own card): information only to a bot.
    const result = markedForBot(await spec.run(CONTACT_APPS[entry.pluginId], entry.key, args), CONTACT_WORDS, Boolean(context.script));
    const text = spec.done(args);
    return eventMessage(text, `${text} in ${entry.account}.`, result);
  }
}]));

/**
 * The contact_change tool, its actions those still switched on.
 * @param {{ appFor: import("./types.js").AppFor, attempt: Function, removed: string[], failed: Function, account: Function, statusLine: object, personAsked: object }} parts
 */
export function buildContactTools({ appFor, attempt, removed, failed, account, statusLine, personAsked }) {
  const actions = Object.keys(CHANGES).filter((name) => !removed.includes(`contact_change.${name}`));
  if (!actions.length) return {};
  async function contactChange({ action, acknowledgement, ...input }) {
    try {
      if (action !== "add" && !input.contactId) return { error: "Give the contactId." };
      // Only an account of an app this action is switched on for in Connect apps (each action its own switch, per app):
      // one switched off is refused in words before any card, and the one left is named by its app, so the card's yes
      // runs there.
      const chosen = await connectedAccounts(appFor(`contact_change.${action}`), Object.keys(CONTACT_APPS), NAME, input.account);
      const [only] = chosen.length === 1 ? chosen : [];
      const named = only ? { account: only.account.startsWith(`${only.app}: `) ? only.account : `${only.app}: ${only.account}` } : {};
      return await attempt(`contact_change.${action}`, { ...input, ...named, personAsked: Boolean(input.personAsked) }, acknowledgement);
    } catch (error) {
      return failed(error);
    }
  }
  const fields = () => z.object({
    name: z.string().max(200).optional(),
    firstName: z.string().max(100).optional(),
    lastName: z.string().max(100).optional(),
    email: z.string().max(300).optional().describe("The first email address; empty takes it away"),
    phone: z.string().max(60).optional().describe("The first phone number; empty takes it away"),
    organisation: z.string().max(200).optional(),
    role: z.string().max(200).optional(),
    address: z.string().max(500).optional(),
    // A day, or empty to take it away: anything else would be read as no day, and the birthday kept there taken away.
    birthday: z.string().max(10).regex(/^(\d{4}-\d{2}-\d{2})?$/u, "a day as YYYY-MM-DD, e.g. 1990-04-07, or empty to take it away").optional()
      .describe("YYYY-MM-DD; empty takes it away")
  });
  return {
    contactChange: createTool(Object.freeze({
      id: "contact_change",
      description:
        "Change the home's connected contacts (Google Contacts, Outlook or CardDAV): change a contact's details (only the fields given), add a contact to an address book, or remove one. Prefer changing the home's contacts records, which change here and there together.",
      inputSchema: inputOnce(`contact_change:${actions}`, [account, statusLine, personAsked], () => z.object({
        action: z.enum(actions),
        acknowledgement: statusLine,
        contactId: z.string().max(300).optional().describe("For change and remove: its id, as contacts_info's changes gives it"),
        contact: z.string().max(200).optional().describe("Its name, for the confirmation"),
        bookId: z.string().max(300).optional().describe("For add: the address book, as contacts_info's books gives it"),
        changes: fields().optional(),
        account: account("Whose contacts, by the account's address or label"),
        personAsked
      })),
      execute: (input, options) => contactChange(input, options)
    }))
  };
}
