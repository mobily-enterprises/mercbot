import { createTool } from "@jskit-ai/agent/server";
import { getDomain, getDomainWithoutSuffix } from "tldts";
import { z } from "zod";
import { computerFailure } from "./computerFailures.js";
import { ConnectedAppError, connectedKeys } from "./connectedApps.js";
import { eventMessage } from "./eventMessage.js";
import { MAIL } from "./mailTools.js";
import { pictureTold } from "./pictureTold.js";
import { CODE, PREFIXED } from "./signInSecrets.js";

// Sign-in codes a site sends by email: a code sent to an inbox the bot can read, it fetches
// itself. The bot never sees a security code: Mercbot finds
// it in a mailbox the person connected and types it straight into the page, as the secure form
// does. Only mail that came in the last few minutes from the site the bot's page is on is read, and
// its code is typed only into a page of that site: the sender's domain has to be registered as the
// page's own, so a page can't have another site's code typed in (D-77).
//
// A site where others can publish (a form on docs.google.com, a SaaS's customer pages) is registered
// as one site with the codes its owner sends, so the site alone can't tell a sign-in from a page
// someone made to collect a code. A code therefore goes in by itself only on a page the sign-in the
// person asked for led to: the bot starts that sign-in with start_sign_in, and the computer keeps its
// chain (packages/computer/src/server/signInChain.js). Anywhere else the person is asked first, on
// a card showing the page's full address and who sent the code, and nothing is typed until they say yes.

/** How far back a code can have come, and how long the bot waits for one still on its way. */
const CODE_MAIL = Object.freeze({ minutes: 10, tries: 12, everyMs: 5000 });

/**
 * D14's one line at a sign-in on a chat's computer, whose sign-ins are the chat's (D-112 rule 3, as D-233 words it):
 * what was signed in to, and that everyone who can open the chat can use it.
 * @param {string} [site]
 */
export const signInLine = (site) => `Signed in to ${site || "a site"} on this chat's computer. Everyone who can open this chat can use it.`;

const CODE_WORDS = /\b(codes?|passcode|otp|one[- ]time|verification|verify|security|pin|sign[- ]?in|log[- ]?in|login|confirm\w*)\b/iu;

/**
 * The sign-in code in an email: the first one on a line that talks about a code (its subject
 * first), or on one of the two lines after it. Null when there's none, rather than any number.
 * "G-123456" style codes give their digits.
 * @param {{ subject?: string, text?: string }} email
 * @returns {string | null}
 */
export function signInCodeIn({ subject = "", text = "" }) {
  const lines = [subject, ...String(text).split(/\r?\n/u)]
    .map((line) => String(line).replace(PREFIXED, " ").trim())
    .filter(Boolean);
  for (const [index, line] of lines.entries()) {
    if (!CODE_WORDS.test(line)) continue;
    for (const near of lines.slice(index, index + 3)) {
      const found = [...near.matchAll(CODE)].map((match) => match[1]);
      if (found.length) return found[0].replace(/[ -]/gu, "");
    }
  }
  return null;
}

/** A site's address as a domain: "https://www.Example.co.uk/login" gives example.co.uk. */
const domainOf = (site) =>
  String(site).trim().toLowerCase().replace(/^https?:\/\//u, "").replace(/^www\./u, "").split(/[/?#:]/u)[0];

/**
 * The domain a site is registered as, by the Public Suffix List: accounts.example.com gives
 * example.com, mail.example.co.uk gives example.co.uk, and someone.github.io stays itself, since
 * anyone can register a site under github.io, as under ltd.uk. Null for an address registered as
 * nothing (an IP address, localhost, a suffix such as co.uk).
 * @param {string} domain
 * @returns {string | null}
 */
export function baseDomain(domain) {
  return getDomain(String(domain).toLowerCase().replace(/\.$/u, ""), { allowPrivateDomains: true }) || null;
}

/** The address an email came from, as written in its From line: "Example <no-reply@example.com>" gives no-reply@example.com. */
const senderOf = (email) => /[^\s<>"]+@[^\s<>"]+/u.exec(email.from || "")?.[0].toLowerCase() || "";

/** Whether an email came from the page's own site: its sender's address is registered as `base`. */
const fromSite = (email, base) => baseDomain(senderOf(email).split("@")[1] || "") === base;

/** The site an address is registered as, or null. */
function siteOf(address) {
  try {
    return baseDomain(new URL(address).hostname);
  } catch {
    return null;
  }
}

/**
 * Whether an address is a site's front page: the domain it's registered as, or its www, with nothing after the slash. A
 * sign-in started there follows the site's own links to its sign-in; one started deeper could start on a page someone
 * else published on that site.
 * @param {string} address
 * @param {string} site A registered domain, as baseDomain gives it.
 */
function isFrontPage(address, site) {
  const { hostname, pathname, search } = new URL(address);
  return (hostname === site || hostname === `www.${site}`) && pathname === "/" && !search;
}

/**
 * Whether the person's words name a site: its address ("example.co.uk"), or its name as a word or a few words run
 * together ("Example", "Origin Energy" for originenergy.com.au).
 * @param {string} text
 * @param {string} site A registered domain, as baseDomain gives it.
 */
export function namesSite(text, site) {
  const said = String(text).toLowerCase();
  if (said.includes(site)) return true;
  const name = String(getDomainWithoutSuffix(site, { allowPrivateDomains: true }) || "").replace(/-/gu, "");
  if (!name) return false;
  const words = said.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.some((_, at) => [1, 2, 3].some((count) => words.slice(at, at + count).join("") === name));
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The mailboxes the person connected that may be read, or none (a mail action switched off in Connect apps stays off). */
async function ownMailboxes(access) {
  try {
    return await connectedKeys({ ...access, own: true }, Object.keys(MAIL), "email");
  } catch (error) {
    if (error instanceof ConnectedAppError) return [];
    throw error;
  }
}

/** The newest code in one mailbox since `since`, from mail that `matches` (the three newest such emails). */
async function codeIn(entry, since, matches) {
  const app = MAIL[entry.pluginId];
  const recent = (await app.recentEmails(entry.key, since)).filter(matches);
  for (const email of recent.slice(0, 3)) {
    const code = signInCodeIn(await app.readEmail(entry.key, email.id));
    if (code) return { code, date: email.date, account: entry.account, from: senderOf(email) };
  }
  return null;
}

/**
 * The newest code in any of the mailboxes from the last `wait.minutes`, trying `wait.tries` times (`found`, or null),
 * and the mailboxes the last look couldn't read, each with why (`unread`): a mailbox whose sign-in expired is never
 * taken for one with no code. Once none can be read, it stops looking.
 * @returns {Promise<{ found: object | null, unread: Array<{ account: string, why: string }> }>}
 */
async function newestCode(mailboxes, matches, wait) {
  const since = new Date(Date.now() - wait.minutes * 60 * 1000);
  let unread = [];
  for (let attempt = 0; attempt < wait.tries; attempt += 1) {
    if (attempt) await pause(wait.everyMs);
    unread = [];
    const looked = (entry) => codeIn(entry, since, matches).catch((error) => {
      unread.push({ account: entry.account, why: error instanceof ConnectedAppError ? error.message : "it didn't answer just now." });
      return null;
    });
    const codes = await Promise.all(mailboxes.map(looked));
    const found = codes.filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    if (found) return { found, unread: [] };
    if (unread.length === mailboxes.length) break;
  }
  return { found: null, unread };
}

/** The mailboxes a look couldn't read, each with why, in one line. */
const unreadLine = (unread) =>
  `Couldn't read ${unread.map(({ account, why }) => `${account} (${why})`).join("; ")}, so the code wasn't looked for there.`;

const CODE_TYPED = "Typed in the sign-in code from your email";
/**
 * The chat's line for a code typed in: where it came from and where it went, never the code. `signIn` (the site and the
 * page it went into) lets a later turn say the computer signed in once the site accepts it (signInsWaiting).
 */
const typedIn = (detail, signIn) => {
  const line = eventMessage(CODE_TYPED, detail);
  return { ...line, body: { ...line.body, signIn } };
};

// How long a login or code typed from a card before the turn (a secure form, a code they said yes to) waits for a page
// showing the site accepted it.
const CARRIED_MS = 60 * 60 * 1000;

/**
 * Whether a page a step showed says the site accepted a login or code typed into it (bug 60): "accepted" on the site it
 * went to with no password field and no sign-in error, and, for a code, moved on from the page it was typed into with
 * no code field; "asked" when that page still asks for the password (or the code) or says it's wrong; null when it
 * can't tell yet (another site, a page asking for a code after a password, a page whose sign-in couldn't be read).
 * @param {{ base: string, url: string, code: boolean }} waiting
 * @param {{ url?: string, login?: { password: boolean, code: boolean, refused: boolean } | null }} page
 */
function signInOutcome(waiting, page) {
  const login = page?.login;
  if (!login || siteOf(page.url) !== waiting.base) return null;
  if (login.password || login.refused || (waiting.code && login.code)) return "asked";
  if (login.code || (waiting.code && page.url === waiting.url)) return null;
  return "accepted";
}

/**
 * A login or code typed into a site's page waits there until a page the bot is shown says the site accepted it (bug
 * 60): D14's line is said then, by `signedIn`, never at the typing. One typed in this turn (`typed`), or before it from
 * a card the person answered (a secure form, a code they said yes to: the chat's newest of each in the last hour, with
 * no line since saying the computer signed in to its site), read once, when a page first could say so.
 * @param {object} shared
 * @param {(signIn: { label: string, kind: string }) => Promise<void>} shared.signedIn D14's line and the computer's note
 * @param {import("./types.js").TurnRepository} shared.turns records.turns
 * @param {string} shared.chatId
 * @param {import("./types.js").CallOptions} shared.call
 */
export function signInsWaiting({ signedIn, turns, chatId, call }) {
  /** By the domain the site is registered as: { label, base, url, code, line }. */
  const waiting = new Map();
  let carried = null;

  /** The domain a typed login waits on: the page's it went into, else its site's. */
  const baseOf = ({ site, url }) => siteOf(/^https?:\/\//iu.test(url) ? url : `https://${site}`) || baseDomain(domainOf(site));

  /**
   * A typed login waiting, unless it's for a site registered as nothing. `line`, the chat's line for a code typed in this
   * turn, posted after the reply, carries it on to a later turn until it's said.
   */
  function wait({ site, url, code, line = null }) {
    const base = baseOf({ site, url });
    if (base) waiting.set(base, { label: site, base, url: String(url || ""), code: Boolean(code), line });
  }

  /** The chat's newest login or code typed from a card, still waiting, read once a turn. */
  async function carriedOver() {
    const createdSince = new Date(Date.now() - CARRIED_MS).toISOString();
    const [form, code] = await Promise.all([
      turns.latestMessage(chatId, { kind: "secure_form", bodyStatus: "submitted", createdSince }, call),
      turns.latestMessage(chatId, { kind: "event", textHas: CODE_TYPED, createdSince }, call)
    ]);
    const typedFrom = [
      form?.body.filled?.some((field) => field === "password" || field === "code")
        ? { id: form.id, site: form.body.site, url: form.body.typedAt || form.body.url || "", code: !form.body.filled.includes("password") }
        : null,
      code?.body.signIn ? { id: code.id, site: code.body.signIn.site, url: code.body.signIn.url, code: true } : null
    ].filter(Boolean);
    const said = await Promise.all(typedFrom.map((one) =>
      turns.latestMessage(chatId, { kind: "event", textHas: signInLine(one.site), afterId: one.id }, call)));
    // One typed in this turn, on the same site, is the one that waits.
    typedFrom.forEach((one, index) => {
      if (!said[index] && !waiting.has(baseOf(one))) wait(one);
    });
  }

  return {
    /** A login (or a code: `code`) typed into `url` for `site` in this turn, with its code's `line` if any. */
    typed: wait,
    /**
     * A page a step showed (its result's page): a waiting sign-in it shows accepted is said, once; one it shows refused
     * after the bot pressed on (`pressed`) gives the bot words to pass on, `signIn`, and stays waiting for another try.
     * @param {object} page
     * @param {{ pressed?: boolean }} [step]
     * @returns {Promise<{ signIn?: string }>}
     */
    async seen(page, { pressed = false } = {}) {
      if (!page?.login) return {};
      carried ??= carriedOver().catch((error) => console.warn(`A sign-in typed before this turn couldn't be read: ${error?.message}`));
      await carried;
      for (const one of waiting.values()) {
        const outcome = signInOutcome(one, page);
        if (outcome === "accepted") {
          waiting.delete(one.base);
          // Said in this turn, so its code's line, posted after the reply, leaves a later turn nothing to wait for.
          if (one.line) delete one.line.body.signIn;
          await signedIn({ label: one.label, kind: "site" });
        }
        if (outcome === "asked" && pressed) {
          return {
            signIn: `The site didn't accept that sign-in: its page still asks for the ${one.code ? "code" : "login"}. ` +
              "Tell the person and ask them for the right one; never look for another way past the sign-in."
          };
        }
      }
      return {};
    }
  };
}

/** Cards the person answers before the bot goes on, which a sign-in can be waiting for. */
const WAITING = new Set(["handover", "secure_form", "choice", "connect"]);

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const START_SIGN_IN_INPUT = z.object({
  address: z.string().min(3).max(2000).describe("The site's front page, such as https://www.example.com/, or the address they gave")
});
const FILL_SIGN_IN_CODE_INPUT = z.object({ site: z.string().min(3).max(200).describe("The site whose page is asking for the code, e.g. example.com") });

/**
 * start_sign_in and fill_sign_in_code: the start of a sign-in the person asked for (the site's front page, or an address
 * they wrote), and a sign-in code the site emailed them, typed into the page in front on the chat's computer. Offered on
 * a turn the person asked for, in any chat (botTools.js, D-77, D14), never for another bot, a routine or an Apps task.
 * Reads only the mailboxes the asker connected (D6: never another's in the home), with read_email's switch, so a mail
 * action switched off in Connect apps stays off; and only what the asker wrote counts as asking. What the computer signs
 * in to is the chat's, said in one line once the site accepts it (`signIns`).
 * @param {object} shared
 * @param {import("./types.js").AppFor} shared.appFor
 * @param {import("@local/computer/server/types").Computer} shared.computer
 * @param {string} shared.computerId
 * @param {string} shared.chatId
 * @param {string} shared.userId the asker
 * @param {import("./types.js").TurnRepository} shared.turns records.turns, for what the asker asked
 * @param {import("./types.js").CallOptions} shared.call
 * @param {import("./types.js").InTime} shared.inTime
 * @param {object[]} shared.before
 * @param {object[]} shared.after
 * @param {(card: { question: string, subline: string, action: { id: string, args: object } }) => void} shared.askFirst
 *   Posts an approval card under the reply.
 * @param {{ name: string, caption: string }[]} shared.screenshots
 * @param {(text: string) => string} shared.untrusted
 * @param {ReturnType<typeof signInsWaiting>} shared.signIns the turn's typed sign-ins, said once a page shows them accepted
 */
export function buildSignInCodeTools({
  appFor,
  computer,
  computerId,
  chatId,
  userId,
  signIns,
  turns,
  call,
  inTime,
  before,
  after,
  askFirst,
  screenshots,
  untrusted
}) {
  // Whether this turn worked on a sign-in, so its chain ends with the turn (finished).
  let signingIn = false;

  /** What the asker wrote in their last few messages in this chat: nobody else's words ask for their sign-in (D6). */
  async function personSaid() {
    const said = await turns.messages(chatId, { role: "user", kind: "text", authorUserId: String(userId) }, { newestFirst: true, limit: 10 }, call);
    return said.map((message) => message.body.text || "").join("\n");
  }

  async function startSignIn({ address: given }) {
    const address = /^https?:\/\//iu.test(given) ? given : `https://${given}`;
    const site = siteOf(address);
    if (!site) return { error: "That isn't a website's address." };
    const said = await personSaid();
    if (!namesSite(said, site)) {
      return {
        error:
          `The person hasn't asked for a sign-in to ${site} in this chat. If it's still what they want, open it with open_web_page: ` +
          "a code it emails then needs their OK on a card first."
      };
    }
    // The sign-in starts on the site's own front page, or at an address the person wrote themselves.
    const written = address.replace(/^https?:\/\//iu, "").replace(/\/$/u, "").toLowerCase();
    if (!isFrontPage(address, site) && !said.toLowerCase().includes(written)) {
      return {
        error:
          `Start the sign-in from the site's front page, https://${site}/, and follow its own sign-in link from there with ` +
          "use_web_page; only an address the person wrote can start it anywhere else."
      };
    }
    signingIn = true;
    try {
      const page = await inTime(computer.startSignIn(String(computerId), address), "Opening the sign-in");
      if (page.screenshot) screenshots.push({ name: page.screenshot, caption: page.title || page.url });
      return {
        url: page.url,
        title: page.title,
        text: untrusted(page.text),
        ...(page.covering ? { covered: untrusted(page.covering) } : {}),
        ...pictureTold(page),
        note:
          "Carry on with the sign-in on this page with use_web_page. A code the site emails goes into the pages it leads to " +
          "with fill_sign_in_code, without asking them; opening an address yourself ends that."
      };
    } catch (error) {
      return { error: `Couldn't open that page: ${await computerFailure(computer, computerId, error)}` };
    }
  }

  async function fillSignInCode({ site }) {
    signingIn = true;
    const domain = domainOf(site);
    // Only for the sign-in at hand: the page in front on the bot's computer has to be on that site. The mail
    // read and the page typed into are the site the page is registered as, not the name the bot gives, so a
    // page that moves on while the code comes gets it only if it's still on that site.
    const page = (await computer.signInPage(String(computerId)).catch(() => null)) || { url: "", inChain: false };
    const pageSite = siteOf(page.url);
    if (!pageSite || baseDomain(domain) !== pageSite) {
      return { error: `Your browser isn't on ${domain}. Open its page asking for the code first, then call this again.` };
    }
    if (after.some((message) => message.body?.action?.id === "fill_sign_in_code")) {
      return { status: "waiting_for_approval", note: "The card asking them is already there; stop here." };
    }
    const mailboxes = await ownMailboxes(appFor("read_email"));
    if (!mailboxes.length) {
      return {
        status: "no inbox to check",
        note: "None of the person's own mailboxes can be read. Use ask_for_login with kind code, so they type it into the secure form."
      };
    }
    const { found, unread } = await newestCode(mailboxes, (email) => fromSite(email, pageSite), CODE_MAIL);
    if (!found && unread.length) {
      return {
        status: "inbox not read",
        note: `${unreadLine(unread)} Tell the person in a line; if they'd rather not sign it in again, use ask_for_login with kind code.`
      };
    }
    if (!found) {
      return {
        status: "no code found",
        note:
          `No email with a code from ${domain} came in the last ${CODE_MAIL.minutes} minutes to ` +
          `${mailboxes.map((entry) => entry.account).join("; ")}. If the site sends it by text or to another address, ` +
          "use ask_for_login with kind code; don't search their mail for it."
      };
    }
    if (!page.inChain || siteOf(page.startedFrom) !== pageSite) {
      // Not a page a sign-in to this site led to: they say yes first, seeing exactly where it would go and from whom.
      askFirst({
        question: `Shall I type the sign-in code from ${found.from} into this page?`,
        subline: page.url,
        action: { id: "fill_sign_in_code", args: { url: page.url, site: pageSite, from: found.from } }
      });
      return {
        status: "waiting_for_approval",
        note:
          "Nothing has been typed: this page wasn't reached from a sign-in they asked you to start, so they have a card " +
          "showing the page's address and the sender, to say yes first. Tell them in a line that it's waiting for their OK; then stop."
      };
    }
    let result;
    try {
      result = await inTime(computer.fill(String(computerId), { site: pageSite, code: found.code, inChain: true }), "Typing in the code");
    } catch (error) {
      return { error: `The code couldn't be typed in: ${await computerFailure(computer, computerId, error)}` };
    }
    if (result.outsideChain) {
      return { status: "page moved on", note: "The page moved on while the code came, and nothing was typed. Look at the page again." };
    }
    if (!result.filled.includes("code")) {
      return { status: "no code field", note: "The page has no field for a code right now. Look at the page again." };
    }
    // The event line says where the code came from and went, never the code itself: the bot never sees security codes.
    const { result: _none, ...line } = typedIn(
      `Typed in the sign-in code ${pageSite} emailed to ${found.account}, without showing it, into ${result.url}, ` +
        `where the sign-in you asked for led from ${page.startedFrom}.`,
      { site: pageSite, url: result.url }
    );
    before.push(line);
    // Signed in only once a page shows the site took it (bug 60).
    signIns.typed({ site: pageSite, url: result.url, code: true, line });
    return {
      status: "filled",
      from: found.account,
      note: "The code is typed in; you never see it. Press the site's button to go on yourself, then check it worked. Never repeat or guess the code."
    };
  }

  /**
   * The turn is over. When it worked on a sign-in and isn't waiting on the person for anything (a card to answer, a
   * secure form, the screen handed over), that sign-in has finished, and so has its chain (D-77).
   */
  async function finished() {
    if (!signingIn || after.some((message) => WAITING.has(message.kind))) return;
    await computer.endSignIn(String(computerId)).catch((error) => console.warn("Ending a sign-in's chain failed; it ends within 10 minutes.", error));
  }

  return {
    tools: {
      startSignIn: createTool(
        Object.freeze({
          id: "start_sign_in",
          description:
            "Open a site the person asked you to sign in to, at its front page or an address they gave you, instead of " +
            "open_web_page; then follow its own sign-in link with use_web_page. A code the site then emails them goes into the " +
            "pages that sign-in leads to (its redirects, forms, buttons and popups) without asking them. Only for a site they named.",
          inputSchema: START_SIGN_IN_INPUT,
          execute: (input, options) => startSignIn(input, options)
        })
      ),
      fillSignInCode: createTool(
        Object.freeze({
          id: "fill_sign_in_code",
          description:
            "When the site open in your browser has emailed a sign-in or verification code, Mercbot finds it in the person's own " +
            "connected inbox and types it into the page; you never see it. Ask the site to send the code to their email first. " +
            "Waits up to a minute for it to arrive. On a page the sign-in you started didn't lead to, it asks them first.",
          inputSchema: FILL_SIGN_IN_CODE_INPUT,
          execute: (input, options) => fillSignInCode(input, options)
        })
      )
    },
    finished
  };
}

/**
 * The person said yes on the card to a code going into a page outside a sign-in's chain (D-77): the newest code from
 * the sender the card named is read again from their own inboxes and typed into that page, only while the page in
 * front is still at the card's address.
 */
export const SIGN_IN_CODE_ACTIONS = {
  fill_sign_in_code: {
    reversible: () => false,
    describe: ({ url, from }) => `type the sign-in code from ${from} into ${url}`,
    question: ({ from }) => `Shall I type the sign-in code from ${from} into this page?`,
    async run({ integrations, call, computer, computerId }, { url, site, from }) {
      const { skip = {} } = await integrations.toolSwitches(call);
      const mailboxes = await ownMailboxes({ integrations, call, skip: skip.read_email || [] });
      const looked = mailboxes.length ? await newestCode(mailboxes, (email) => senderOf(email) === from, { ...CODE_MAIL, tries: 1 }) : null;
      const found = looked?.found ?? null;
      const couldnt = (why) => eventMessage("Couldn't type in the sign-in code", why);
      if (!found && looked?.unread.length) return couldnt(`${unreadLine(looked.unread)} Once it can be read, ask again.`);
      if (!found) {
        return couldnt(
          `No email with a code from ${from} came to their own inboxes in the last ${CODE_MAIL.minutes} minutes. Ask the site to send a new code, then ask again.`
        );
      }
      let result;
      try {
        result = await computer.fill(String(computerId), { site, code: found.code, onlyAt: url });
      } catch (error) {
        return couldnt(`${error.message} It was for ${url}.`);
      }
      if (!result.filled.includes("code")) return couldnt(`The page ${url} has no field for a code right now. Open the page that asks for the code, then ask again.`);
      // The chat is told the computer signed in once a page in the bot's next turn shows the site took it (bug 60).
      return typedIn(
        `Typed in the sign-in code ${from} emailed to ${found.account}, without showing it, into ${url}, as they said yes.`,
        { site, url: result.url || url }
      );
    }
  }
};
