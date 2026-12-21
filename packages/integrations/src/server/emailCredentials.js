import { randomUUID } from "node:crypto";
import { MAIL_PORTS, imapClient, mailProblem, senderOf, smtpTransport } from "@local/account/mail-servers";
import { CREDENTIALS_REFUSED } from "./credentials.js";
import { ConnectionError } from "./oauth.js";

// Email from any provider (plan item 14): a person's own mailbox, connected with its address and an app password, read
// over IMAP and sent through their own mail server over SMTP (mailServers.js), as a mail program does. The servers are
// filled in from the address's domain for the common providers, and typed for any other. Microsoft's mailboxes take no
// passwords for mail programs any more, so their addresses are pointed to the Outlook connection. Saving signs in to
// both servers; `test` also sends the person a test message and looks for it in their inbox, step by step.

/**
 * The servers of the common providers, by the domains of their addresses (each provider's own help page, 4 Dec 2026). The
 * setup guide (plugins/email/plugin.json `credentials.setup`, `filled`) opens on the same domains.
 */
export const EMAIL_PRESETS = Object.freeze([
  { provider: "Gmail", domains: ["gmail.com", "googlemail.com"], imap: { host: "imap.gmail.com", port: 993 }, smtp: { host: "smtp.gmail.com", port: 465 } },
  // iCloud signs in to IMAP with the name part of the address, and to SMTP with the whole of it.
  { provider: "iCloud", domains: ["icloud.com", "me.com", "mac.com"], imap: { host: "imap.mail.me.com", port: 993, local: true }, smtp: { host: "smtp.mail.me.com", port: 587 } },
  { provider: "Fastmail", domains: ["fastmail.com", "fastmail.fm"], imap: { host: "imap.fastmail.com", port: 993 }, smtp: { host: "smtp.fastmail.com", port: 465 } },
  { provider: "Yahoo", domains: ["yahoo.com", "ymail.com", "rocketmail.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "yahoo.it", "yahoo.es"], imap: { host: "imap.mail.yahoo.com", port: 993 }, smtp: { host: "smtp.mail.yahoo.com", port: 465 } },
  { provider: "Zoho", domains: ["zoho.com", "zohomail.com"], imap: { host: "imap.zoho.com", port: 993 }, smtp: { host: "smtp.zoho.com", port: 465 } }
]);
/** Microsoft's own addresses: Outlook.com and its older names. */
const MICROSOFT = /^(outlook|hotmail|live|msn|passport)\.[a-z]{2,3}(\.[a-z]{2})?$/u;
const ADDRESS = /^[^\s@]+@([a-z0-9-]+(\.[a-z0-9-]+)+)$/u;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;
/** How long the test looks for its message in the inbox, and how often. */
const ARRIVAL = Object.freeze({ waitMs: 12000, everyMs: 2000 });
const KEY_SECONDS = 3600;

const refused = (message, code, params = {}) => new ConnectionError(400, message, { code, params });

/** The preset for an address's domain, or null. */
export const emailPreset = (address) => EMAIL_PRESETS.find((preset) => preset.domains.includes(String(address).split("@")[1])) || null;

/**
 * A server's name and port as typed, or the preset's, checked: a host name (never an address in it), and a port the
 * server kind takes with TLS.
 */
function server(kind, typedHost, typedPort, preset) {
  const host = String(typedHost || preset?.host || "").trim().toLowerCase();
  const port = Number(String(typedPort || "").trim() || preset?.port || (kind === "imap" ? 993 : 465));
  const label = kind === "imap" ? "incoming (IMAP)" : "outgoing (SMTP)";
  if (!host) throw refused(`Give the ${label} server's name: your provider's help lists it ("How to set it up").`, "integrations_email_server_missing", { kind });
  if (!HOST.test(host)) throw refused(`The ${label} server is a name such as mail.example.com.`, "integrations_email_server_invalid", { kind });
  if (!Object.hasOwn(MAIL_PORTS[kind], port)) {
    throw refused(`The ${label} server's port is ${Object.keys(MAIL_PORTS[kind]).join(" or ")}: Mercbot uses encrypted connections only.`, "integrations_email_port_invalid", { kind });
  }
  return { host, port };
}

/**
 * The Email kind of credentials (credentials.js).
 * @param {object} dependencies
 * @param {{ resolve?: Function, Client?: Function, createTransport?: Function }} dependencies.connecting how the
 *   servers are reached (mailServers.js): `resolve`, a server name's public address (a test copy's lets a stand-in on
 *   this machine through); `Client` and `createTransport`, a test's stand-ins for the libraries. The kind hands it on
 *   (`connecting`) with each key, so the bots' mail tools reach an account's servers as its check did (imapApps.js).
 */
export function createEmailCredentials({ connecting }) {

  function normalize(values) {
    const address = String(values.address).trim().toLowerCase();
    const domain = ADDRESS.exec(address)?.[1];
    if (!domain) throw refused("Give your whole email address, such as pat@example.com.", "integrations_email_address_invalid");
    if (MICROSOFT.test(domain)) {
      throw refused("Microsoft's mailboxes don't take passwords from mail programs any more: connect Outlook instead, in Connect accounts.", "integrations_email_microsoft");
    }
    const preset = emailPreset(address);
    const imap = server("imap", values.imapHost, values.imapPort, preset?.imap);
    const smtp = server("smtp", values.smtpHost, values.smtpPort, preset?.smtp);
    const username = String(values.username || "").trim() || (preset?.imap.local ? address.split("@")[0] : address);
    // The name shown beside the address on what's sent, on one line (a line break would start a header of its own).
    const name = String(values.name || "").replace(/[\p{Cc}\s]+/gu, " ").trim();
    return {
      ...(name ? { name } : {}),
      address,
      password: String(values.password),
      username,
      imapHost: imap.host,
      imapPort: String(imap.port),
      smtpHost: smtp.host,
      smtpPort: String(smtp.port)
    };
  }

  /** What the bots' mail provider signs in with (imapApps.js): the servers, the username and the password; and the name it sends as. */
  const settingsOf = (values) => ({
    ...(values.name ? { name: values.name } : {}),
    address: values.address,
    username: values.username,
    password: values.password,
    imap: { host: values.imapHost, port: Number(values.imapPort) },
    // SMTP signs in with the whole address where the provider's IMAP takes the name part (iCloud); a server of one's own
    // with the username typed.
    smtp: {
      host: values.smtpHost,
      port: Number(values.smtpPort),
      username: emailPreset(values.address)?.imap.local ? values.address : values.username
    }
  });

  const org = (values) => values.imapHost;
  const api = (values) => values.address;

  /** The key: the settings, made with no request; the servers check them each time. */
  async function mint(values) {
    return { access: JSON.stringify(settingsOf(values)), expiresAt: new Date(Date.now() + KEY_SECONDS * 1000).toISOString() };
  }

  /** Signed in to both servers, or the first refusal, in words; the IMAP client logged out either way. */
  async function signIn(settings) {
    let client = null;
    try {
      client = await imapClient(settings, connecting);
      await client.mailboxOpen("INBOX", { readOnly: true });
    } catch (error) {
      throw refused(mailProblem(error, settings.imap.host), error?.authenticationFailed ? CREDENTIALS_REFUSED : "integrations_email_imap_failed", { server: "imap" });
    } finally {
      await client?.logout().catch(() => {});
    }
    try {
      await (await smtpTransport(settings, connecting)).verify();
    } catch (error) {
      throw refused(mailProblem(error, settings.smtp.host), error?.code === "EAUTH" ? CREDENTIALS_REFUSED : "integrations_email_smtp_failed", { server: "smtp" });
    }
  }

  /** Saving: both servers take the address and password. */
  async function check({ values }) {
    await signIn(settingsOf(values));
    return { label: values.address, matched: [], unmatched: [], more: false };
  }

  /**
   * The Test button: each step in words, `ok` or not, stopping at the first that fails: signed in to read, signed in to
   * send, a test message sent to the address itself, and it arriving in the inbox within a few seconds (a late one is
   * said to look for, not a failure of the settings).
   */
  async function test(values) {
    const settings = settingsOf(values);
    const steps = [];
    const step = (id, ok, words) => steps.push({ id, ok, words });
    try {
      await signIn(settings);
    } catch (error) {
      if (error.params?.server === "smtp") step("read", true, `Signed in to ${settings.imap.host} to read your mail.`);
      step(error.params?.server === "smtp" ? "send" : "read", false, error.message);
      return { ok: false, steps };
    }
    step("read", true, `Signed in to ${settings.imap.host} to read your mail.`);
    step("send", true, `Signed in to ${settings.smtp.host} to send.`);
    const mark = randomUUID().slice(0, 8);
    const subject = `Mercbot test ${mark}`;
    try {
      await (await smtpTransport(settings, connecting)).sendMail({
        from: senderOf(settings),
        to: settings.address,
        subject,
        text: "Mercbot sent this to check it can send and receive your email. You can delete it."
      });
    } catch (error) {
      step("sent", false, mailProblem(error, settings.smtp.host));
      return { ok: false, steps };
    }
    step("sent", true, `Sent a test message to ${settings.address}.`);
    const arrived = await arrival(settings, subject);
    step("received", arrived, arrived
      ? "It arrived in your inbox: Mercbot can send and receive your email."
      : "It hasn't reached your inbox yet. Look for it there in a minute, and in Spam: sending works either way.");
    return { ok: true, steps };
  }

  /** Whether a message with `subject` is in the inbox within ARRIVAL's wait. */
  async function arrival(settings, subject) {
    const client = await imapClient(settings, connecting).catch(() => null);
    if (!client) return false;
    try {
      for (let waited = 0; waited <= ARRIVAL.waitMs; waited += ARRIVAL.everyMs) {
        // The pause between looks: this module's own timer, so a test's clock (moduleClock) moves it.
        if (waited) await new Promise((resolve) => setTimeout(resolve, ARRIVAL.everyMs));
        await client.mailboxOpen("INBOX", { readOnly: true });
        const found = await client.search({ subject }, { uid: true });
        if (found?.length) return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      await client.logout().catch(() => {});
    }
  }

  return Object.freeze({
    name: "Email",
    // Saving signs in with the typed password, so it's a try (credentials.js takeTry).
    signsIn: true,
    // How its servers are reached, handed on with each key (connections.js reachOf) to the bots' mail tools.
    connecting,
    normalize,
    org,
    api,
    mint,
    check,
    test
  });
}
