import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import { publicHost } from "./publicAddress.js";

// A person's own mail servers, reached for an Email account (any provider, plan item 14): IMAP to read and SMTP to send,
// signed in with their address and an app password. Each server's name is checked first (every address it has must be
// public, publicAddress.js) and the connection made to the address checked, with the name as TLS's servername, so the
// certificate is still checked against the name and a name can't switch to an address inside after the check. TLS only:
// IMAP on 993 (implicit) or 143 with STARTTLS required, SMTP on 465 (implicit) or 587 with STARTTLS required. Every
// connection has timeouts, so a server that never answers ends the call.

/** The ports each server may use, and whether TLS starts at once on them. */
export const MAIL_PORTS = Object.freeze({
  imap: Object.freeze({ 993: true, 143: false }),
  smtp: Object.freeze({ 465: true, 587: false })
});
const TIMEOUTS = Object.freeze({ connect: 15000, greeting: 15000, socket: 60000 });

/**
 * A signed-in IMAP client for `settings`, or a refusal in the words `mailProblem` gives. The caller logs out.
 * @param {{ imap: { host: string, port: number }, username: string, password: string }} settings
 * @param {{ resolve?: (host: string) => Promise<string>, Client?: typeof ImapFlow }} [options] `resolve`: the public
 *   address for a name (publicHost; a test's own, which reaches no DNS); `Client`: the library's, or a test's stand-in
 */
export async function imapClient(settings, { resolve = publicHost, Client = ImapFlow } = {}) {
  const { host, port } = settings.imap;
  const address = await resolve(host);
  const client = new Client({
    host: address,
    servername: host,
    port: Number(port),
    secure: Boolean(MAIL_PORTS.imap[port]),
    doSTARTTLS: !MAIL_PORTS.imap[port],
    auth: { user: settings.username, pass: settings.password },
    connectionTimeout: TIMEOUTS.connect,
    greetingTimeout: TIMEOUTS.greeting,
    socketTimeout: TIMEOUTS.socket,
    logger: false
  });
  await client.connect();
  return client;
}

/**
 * An SMTP transport for `settings`, its address checked; `verify()` signs in without sending.
 * @param {{ smtp: { host: string, port: number, username?: string }, username: string, password: string }} settings
 * @param {{ resolve?: (host: string) => Promise<string>, createTransport?: typeof nodemailer.createTransport }} [options]
 */
export async function smtpTransport(settings, { resolve = publicHost, createTransport = nodemailer.createTransport } = {}) {
  const { host, port } = settings.smtp;
  const address = await resolve(host);
  return createTransport({
    host: address,
    port: Number(port),
    secure: Boolean(MAIL_PORTS.smtp[port]),
    requireTLS: !MAIL_PORTS.smtp[port],
    tls: { servername: host },
    auth: { user: settings.smtp.username || settings.username, pass: settings.password },
    connectionTimeout: TIMEOUTS.connect,
    greetingTimeout: TIMEOUTS.greeting,
    socketTimeout: TIMEOUTS.socket
  });
}

/**
 * Whom an account's mail is from: its address, beside the name the person gave it ("Pat Smith <pat@example.com>"), as
 * nodemailer takes it.
 * @param {{ address: string, name?: string }} settings
 */
export const senderOf = (settings) => (settings.name ? { name: settings.name, address: settings.address } : settings.address);

/**
 * A message as raw MIME, to append to a folder or send whole: nodemailer's composer, attachments as `{ name, type, data }`.
 * @param {{ from: string | { name: string, address: string }, to: string[], cc?: string[], subject?: string, text?: string, inReplyTo?: string,
 *   attachments?: Array<{ name: string, type?: string, data: string | Buffer }> }} message
 * @returns {Promise<Buffer>}
 */
export function mailSource({ from, to, cc = [], subject = "", text = "", inReplyTo = "", attachments = [] }) {
  return new MailComposer({
    from,
    to,
    cc,
    subject,
    text,
    ...(inReplyTo ? { inReplyTo, references: inReplyTo } : {}),
    attachments: attachments.map((file) => ({ filename: file.name, contentType: file.type || "application/octet-stream", content: Buffer.from(file.data) }))
  }).compile().build();
}

/**
 * What went wrong reaching a mail server, in words for the person: a password turned down (with what usually fixes it),
 * a server not found, not reached, not public, without a certificate for its name, or not encrypting on that port.
 * @param {any} error the library's
 * @param {string} host the server's name
 */
export function mailProblem(error, host) {
  const said = `${error?.responseText || ""} ${error?.response || ""} ${error?.message || ""}`;
  if (error?.code === "PRIVATE_ADDRESS") return `${host} isn't an address on the internet, so Mercbot doesn't connect to it.`;
  if (error?.code === "HOST_NOT_FOUND" || error?.code === "ENOTFOUND") return `${host} couldn't be found: check the server's name.`;
  if (/application-specific password|app password|534-5\.7\.9/iu.test(said)) {
    return `${host} wants an app password, not your account's own password. "How to set it up" says how to make one.`;
  }
  if (error?.authenticationFailed || error?.code === "EAUTH" || /AUTHENTICATIONFAILED|535|invalid credentials|authentication failed/iu.test(said)) {
    return `${host} didn't take that address and password. Use an app password, made for Mercbot ("How to set it up" says how).`;
  }
  if (/IMAP.*(disabled|not enabled)|not enabled for IMAP/iu.test(said)) return `${host} has IMAP switched off for this account: turn it on in its settings.`;
  if (/certificate|CERT_|self.signed/iu.test(said)) return `${host} didn't show a valid certificate for its name, so Mercbot didn't send the password.`;
  // A port that takes no encryption the way it was asked (TLS at once on 993 and 465, STARTTLS on 143 and 587): the
  // encryption library's own words (OpenSSL's "wrong version number") mean nothing to the person.
  if (["ETLS", "EPROTO"].includes(error?.code) || /EPROTO|wrong version number|SSL routines|ERR_SSL|STARTTLS/iu.test(`${said} ${error?.code || ""}`)) {
    return `${host} didn't start an encrypted connection on that port: check the port your provider's help gives.`;
  }
  if (/ETIMEDOUT|ECONNREFUSED|ECONNRESET|timed? ?out|EHOSTUNREACH/iu.test(said)) return `${host} didn't answer on that port: check the server's name and port.`;
  return `${host} refused: ${String(error?.responseText || error?.response || error?.message || "no reason given").slice(0, 200)}`;
}
