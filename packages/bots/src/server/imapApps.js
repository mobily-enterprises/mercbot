import { imapClient, mailProblem, mailSource, senderOf, smtpTransport } from "@local/account/mail-servers";
import { ConnectedAppError, htmlWords, oneLineHeaders } from "./connectedApps.js";

// An Email account's mailbox (any provider, plan item 14), answering what the mail tools ask of Gmail and Outlook
// (mailTools.js MAIL): read and search over IMAP, send through the person's own mail server over SMTP with a copy in
// Sent (Gmail keeps its own), drafts in the Drafts folder, labels as folders, sorting as moves to the mailbox's own
// special folders. The key is the account's settings (emailCredentials.js `mint`); each call signs in, works and signs
// out. A message's id is "<uid>@<folder>" (4211@INBOX), as IMAP names it; a move gives it a new one, which is answered.

const SHOWN = 10;
const DRAFTS_SHOWN = 20;
const THREAD_MOST = 20;
const TEXT_MAX = 40000;
const THREAD_TEXT_MAX = 8000;
/** The most of a message part read for its text, before it is cut. */
const PART_BYTES = 512 * 1024;
const ARRIVED_MOST = 50;
const ARRIVED_PAGE = 25;
/** How many Message-IDs one OR'd search names at most: a server takes a command line of a few kilobytes. */
const SEARCH_MOST = 50;
/** The special folders, by their IMAP special-use flag (RFC 6154), and the usual names of servers that lack them. */
const SPECIAL = Object.freeze({
  drafts: { use: "\\Drafts", names: ["Drafts", "Draft"] },
  sent: { use: "\\Sent", names: ["Sent", "Sent Items", "Sent Messages", "Sent Mail"] },
  trash: { use: "\\Trash", names: ["Trash", "Deleted Items", "Deleted Messages", "Bin"] },
  junk: { use: "\\Junk", names: ["Junk", "Spam", "Junk E-mail", "Bulk Mail"] },
  archive: { use: "\\Archive", names: ["Archive", "Archives"] },
  all: { use: "\\All", names: [] }
});

/** The account's settings, from its key; `connecting` is a test's stand-ins for the libraries and the name lookup. */
function settingsOf(key) {
  try {
    return { ...JSON.parse(key.token), connecting: key.connecting || {} };
  } catch {
    throw new ConnectedAppError("This email account's settings can't be read: enter its details again in Connect accounts.");
  }
}

/** Gmail keeps a copy of what its SMTP sends, so none is added to Sent; others don't, so one is. */
const keepsSent = (settings) => settings.imap.host === "imap.gmail.com";

// imapflow's (and the socket's) codes for a connection that didn't come up, dropped, or stopped answering.
const LOST = new Set([
  "CONNECT_TIMEOUT", "GREETING_TIMEOUT", "UPGRADE_TIMEOUT", "ClosedAfterConnectTLS", "ClosedAfterConnectText", "NoConnection",
  "EConnectionClosed", "ETIMEOUT", "ETHROTTLE", "StateLogout", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH",
  "ENETUNREACH", "EAI_AGAIN"
]);
const lost = (error) => LOST.has(String(error?.code || ""));
/** A sign-in the server turned down: imapflow's, or nodemailer's EAUTH. */
const turnedDown = (error) => Boolean(error?.authenticationFailed) || error?.code === "EAUTH";

const passwordTurnedDown = (host) => Object.assign(new ConnectedAppError(
  `${host} turned down this email account's password, so nothing was done: it may have been changed, or its app password ` +
    "withdrawn. Its details are entered again in Connect accounts, with an app password made for Mercbot."
), { passwordRefused: true });
const unreached = (host) => new ConnectedAppError(
  `${host} couldn't be reached just now, so nothing was done. Try again in a few minutes; if it keeps happening, check the ` +
    "account's server in Connect accounts."
);

/**
 * The library's own words for what went wrong, logged with the server's name (never a password): the words a bot and a
 * person read are Mercbot's, and the detail stays where whoever runs the copy can find it.
 */
const logged = (error, host) => console.warn(`The mail server ${host} failed: ${error?.code || ""} ${error?.message || error}`.replace(/\s+/gu, " "));

/**
 * What went wrong with a mail server, in words a bot passes on and a person acts on, never imapflow's own ("Command
 * failed", "Connection not available", "Socket timeout"): a password turned down; a server not reached (`connecting`);
 * one that stopped answering partway, after which a read did nothing but a change (`change`) may have been made, so it
 * is looked at before it's tried again; else the server's own refusal (mailProblem).
 * @param {any} error
 * @param {string} host
 * @param {{ connecting?: boolean, change?: boolean }} [request]
 */
function mailTrouble(error, host, { connecting = false, change = false } = {}) {
  if (error instanceof ConnectedAppError) return error;
  if (turnedDown(error)) return passwordTurnedDown(host);
  if (!lost(error)) return new ConnectedAppError(mailProblem(error, host));
  logged(error, host);
  if (connecting) return unreached(host);
  if (change) {
    return new ConnectedAppError(
      `${host} stopped answering partway, so it isn't known whether this was done. Look in the mailbox before trying it again: ` +
        "trying again could do it twice.",
      { unsure: true }
    );
  }
  return new ConnectedAppError(`${host} stopped answering partway, so nothing was read. Try again in a few minutes.`);
}

/**
 * What went wrong sending through SMTP (nodemailer's error), in words: a password turned down; a server not reached,
 * so nothing went; one that stopped answering partway, after which the email may have gone, so it's never sent again
 * before that's known; else the server's own refusal (a recipient turned down).
 * @param {any} error
 * @param {string} host
 */
function sendTrouble(error, host) {
  if (turnedDown(error)) return passwordTurnedDown(host);
  const code = String(error?.code || "");
  const before = String(error?.originalCode || "");
  const notSent = code === "EDNS" || (code === "ETIMEDOUT" && error?.timeoutType !== "SOCKET_TIMEOUT") ||
    ["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN"].includes(before);
  if (!notSent && !["ETIMEDOUT", "ECONNECTION", "ESOCKET"].includes(code)) return new ConnectedAppError(mailProblem(error, host));
  logged(error, host);
  if (notSent) return unreached(host);
  return new ConnectedAppError(
    `${host} stopped answering partway, so it isn't known whether the email went: don't send it again before finding out ` +
      "(ask whoever it was for), as it could go twice.",
    { unsure: true }
  );
}

/**
 * `work(client)` signed in to the account, signed out after; what went wrong in the words the person reads
 * (mailTrouble). `change`: the work changes the mailbox or sends.
 */
async function withMailbox(key, work, { change = false } = {}) {
  const settings = settingsOf(key);
  let client;
  // A password the server turned down signs the account out once (connectedApps.js `refused`), so Connect apps asks
  // for its details again (2026-12-06).
  const said = async (trouble) => {
    // A key connectedApps.js made has `refused`; a check's own key in Connect apps has none.
    if (trouble.passwordRefused && key.refused) await key.refused();
    return trouble;
  };
  try {
    client = await imapClient(settings, settings.connecting);
  } catch (error) {
    throw await said(mailTrouble(error, settings.imap.host, { connecting: true }));
  }
  try {
    return await work(client, settings);
  } catch (error) {
    throw await said(mailTrouble(error, settings.imap.host, { change }));
  } finally {
    await client.logout().catch(() => {});
  }
}

/**
 * A folder opened, or `missing()`, the refusal in words, when the server says no (a NO: it isn't there any more); a
 * connection that failed goes up as it is (mailTrouble).
 */
async function openFolder(client, folder, options, missing) {
  try {
    return await client.mailboxOpen(folder, options);
  } catch (error) {
    if (error?.responseStatus === "NO") throw missing();
    throw error;
  }
}

/** A message's id as the tools pass it: its uid and its folder. */
function placeOf(id) {
  const text = String(id || "");
  const at = text.indexOf("@");
  const uid = Number(text.slice(0, at));
  if (at < 1 || !Number.isInteger(uid) || uid < 1 || !text.slice(at + 1)) {
    throw new ConnectedAppError(`"${text}" isn't an email's id here: an email account's ids look like 4211@INBOX, from a search or a list.`);
  }
  return { uid, folder: text.slice(at + 1) };
}
const idOf = (uid, folder) => `${uid}@${folder}`;

const addressList = (list) => (list || []).map((entry) => (entry.name ? `${entry.name} <${entry.address}>` : entry.address)).filter(Boolean).join(", ");
const list = (value) => (Array.isArray(value) ? value : String(value || "").split(",")).map((entry) => String(entry).trim()).filter(Boolean);
/** An envelope's people as a message's To or Cc takes them, each whole: a name with a comma in it stays one person. */
const peopleOf = (entries) => (entries || []).filter((entry) => entry.address)
  .map((entry) => (entry.name ? `"${String(entry.name).replace(/["\\]/gu, "")}" <${entry.address}>` : entry.address));
/** A message's raw text without its Bcc line: those people get it, and no one else reads their names. */
function withoutBcc(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
  const end = text.search(/\r?\n\r?\n/u);
  const head = end < 0 ? text : text.slice(0, end);
  const kept = head.replace(/^bcc:.*(?:\r?\n[ \t].*)*(?:\r?\n|$)/gimu, "");
  return end < 0 ? kept : `${kept}${text.slice(end)}`;
}

/** A message as a list shows it. */
const listed = (message, folder) => ({
  id: idOf(message.uid, folder),
  from: addressList(message.envelope?.from),
  subject: message.envelope?.subject || "",
  date: (message.internalDate || message.envelope?.date || new Date(0)).toISOString(),
  snippet: "",
  unread: !message.flags?.has("\\Seen")
});

/** The messages `uids` of the open folder, newest first. */
async function fetched(client, uids, folder) {
  if (!uids.length) return [];
  const found = [];
  for await (const message of client.fetch(uids.join(","), { uid: true, envelope: true, flags: true, internalDate: true }, { uid: true })) {
    found.push(listed(message, folder));
  }
  return found.sort((a, b) => b.date.localeCompare(a.date));
}

/** A folder by its path or name, as the person calls it, or a refusal naming how to find one. */
async function folderNamed(client, name) {
  const wanted = String(name || "").trim().toLowerCase();
  const folders = await client.list();
  const found = folders.find((folder) => folder.path.toLowerCase() === wanted) ||
    folders.find((folder) => folder.name.toLowerCase() === wanted);
  if (!found) throw new ConnectedAppError(`There's no folder called ${name} in this mailbox; its labels list shows them.`);
  return found.path;
}

/** One of the mailbox's special folders (Drafts, Sent, Trash, Junk, Archive), by its flag or its usual name. */
async function specialFolder(client, kind, { required = true } = {}) {
  const folders = await client.list();
  const { use, names } = SPECIAL[kind];
  const found = folders.find((folder) => folder.specialUse === use) ||
    folders.find((folder) => names.some((name) => [folder.path, folder.name].some((own) => own.toLowerCase() === name.toLowerCase())));
  if (!found && required) throw new ConnectedAppError(`This mailbox has no ${kind} folder Mercbot can find.`);
  return found?.path || "";
}

/** A message's text part, from its structure: its plain text, else its first HTML part (never an attachment), or null. */
function textPart(structure) {
  const parts = [];
  (function walk(node) {
    if (!node) return;
    if (!node.childNodes?.length && /^text\/(plain|html)$/u.test(node.type) && node.disposition !== "attachment") parts.push(node);
    for (const child of node.childNodes || []) walk(child);
  })(structure);
  return parts.find((part) => part.type === "text/plain") || parts[0] || null;
}

/**
 * The text of a message: its plain text part, else its HTML part's words, read up to PART_BYTES and decoded as a
 * conversation's are (partWords), so a flowed one is joined whether it's read alone or in its conversation (2026-12-06).
 */
async function messageText(client, uid, structure) {
  const chosen = textPart(structure);
  if (!chosen) return "";
  const number = chosen.part || "1";
  const query = { uid: true, bodyParts: [{ key: number, start: 0, maxLength: PART_BYTES }] };
  const message = await client.fetchOne(String(uid), query, { uid: true });
  return partWords(message?.bodyParts?.get(number), chosen);
}

/** Quoted-printable bytes as they were: soft line breaks out, each =XX the byte it names. */
function fromQuotedPrintable(bytes) {
  const text = bytes.toString("latin1").replace(/=\r?\n/gu, "");
  const out = [];
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "=" && /^[0-9a-f]{2}$/iu.test(text.slice(at + 1, at + 3))) {
      out.push(Number.parseInt(text.slice(at + 1, at + 3), 16));
      at += 2;
    } else {
      out.push(text.charCodeAt(at) & 0xff);
    }
  }
  return Buffer.from(out);
}

/** Text in a charset as UTF-8; one Node doesn't know is read as UTF-8, as imapflow leaves an unknown one. */
function inCharset(bytes, charset) {
  try {
    return new TextDecoder(String(charset || "utf-8").trim() || "utf-8").decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

/** Lines of format=flowed text (RFC 3676) joined where they were broken softly (a line ending in a space). */
function unflowed(text, delSp) {
  let out = "";
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.startsWith(" ") ? raw.slice(1) : raw;
    const soft = line.endsWith(" ") && line !== "-- ";
    out += soft ? (delSp ? line.slice(0, -1) : line) : `${line}\n`;
  }
  return out.replace(/\n$/u, "");
}

/**
 * A text part's words from its bytes as the server keeps them (a fetch of the part, not imapflow's download): its transfer encoding
 * undone, format=flowed lines joined, in UTF-8 from its charset; an HTML part's words only.
 * @param {Buffer | undefined} raw
 * @param {{ type: string, encoding?: string, parameters?: Record<string, string> }} node
 */
function partWords(raw, node) {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw || "");
  const encoding = String(node.encoding || "").toLowerCase();
  const decoded = encoding === "base64"
    ? Buffer.from(bytes.toString("latin1").replace(/[^a-z0-9+/]/giu, ""), "base64")
    : encoding === "quoted-printable" ? fromQuotedPrintable(bytes) : bytes;
  const { charset, format, delsp } = node.parameters || {};
  let text = inCharset(decoded, charset);
  if (String(format || "").toLowerCase() === "flowed") text = unflowed(text, String(delsp || "").toLowerCase() === "yes");
  return node.type === "text/plain" ? text : htmlWords(text);
}

/**
 * Messages `uids` of the open folder as a conversation shows them (who, when, their text), in two or three requests
 * however many they are: one fetch of their envelopes and structures, then one of their text parts for each part
 * number among them (most messages' is "1"), each read up to PART_BYTES. Never a request per message.
 * @param {import("imapflow").ImapFlow} client
 * @param {string} folder
 * @param {number[]} uids
 * @param {number} textMax
 */
async function readMany(client, folder, uids, textMax) {
  if (!uids.length) return [];
  const found = [];
  for await (const message of client.fetch(uids.join(","), { uid: true, envelope: true, bodyStructure: true, internalDate: true }, { uid: true })) {
    found.push({ message, part: textPart(message.bodyStructure) });
  }
  const byNumber = new Map();
  for (const entry of found) {
    if (entry.part) byNumber.set(entry.part.part || "1", [...(byNumber.get(entry.part.part || "1") || []), entry]);
  }
  const texts = new Map();
  for (const [number, entries] of byNumber) {
    const range = entries.map((entry) => entry.message.uid).join(",");
    const query = { uid: true, bodyParts: [{ key: number, start: 0, maxLength: PART_BYTES }] };
    for await (const message of client.fetch(range, query, { uid: true })) {
      const entry = entries.find((one) => one.message.uid === message.uid);
      if (entry) texts.set(message.uid, partWords(message.bodyParts?.get(number), entry.part));
    }
  }
  return found.map(({ message }) => ({
    id: idOf(message.uid, folder),
    from: addressList(message.envelope?.from),
    to: addressList(message.envelope?.to),
    date: (message.internalDate || message.envelope?.date || new Date(0)).toISOString(),
    text: (texts.get(message.uid) || "").slice(0, textMax)
  }));
}

/**
 * The uids in the open folder of the messages with these Message-IDs, by Message-ID: one search for every SEARCH_MOST
 * of them (their header criteria OR'd) and one fetch of what it found, whose envelopes say which is which, never a
 * search per message. An id matches only itself, never a longer one holding it.
 * @param {import("imapflow").ImapFlow} client
 * @param {string[]} messageIds
 * @returns {Promise<Map<string, number[]>>}
 */
async function uidsByMessageId(client, messageIds) {
  const wanted = [...new Set(messageIds.filter(Boolean))];
  const found = new Map();
  for (let start = 0; start < wanted.length; start += SEARCH_MOST) {
    const some = wanted.slice(start, start + SEARCH_MOST);
    const criteria = some.length === 1 ? { header: { "message-id": some[0] } } : { or: some.map((id) => ({ header: { "message-id": id } })) };
    const uids = (await client.search(criteria, { uid: true })) || [];
    if (!uids.length) continue;
    for await (const message of client.fetch(uids.join(","), { uid: true, envelope: true }, { uid: true })) {
      const id = message.envelope?.messageId;
      if (some.includes(id)) found.set(id, [...(found.get(id) || []), message.uid]);
    }
  }
  return found;
}

/** Whether a message has attachments, from its structure. */
const hasAttachments = (structure) => (function walk(node) {
  if (!node) return false;
  if (node.disposition === "attachment") return true;
  return (node.childNodes || []).some(walk);
})(structure);

/** One message, whole, from its folder: who and when, and its text. */
async function readOne(client, id, textMax = TEXT_MAX) {
  const { uid, folder } = placeOf(id);
  const gone = () => new ConnectedAppError(`There's no email ${id} in this mailbox any more.`);
  await openFolder(client, folder, { readOnly: true }, gone);
  const wanted = { uid: true, envelope: true, bodyStructure: true, internalDate: true, threadId: true };
  const message = await client.fetchOne(String(uid), wanted, { uid: true });
  if (!message) throw gone();
  const { envelope } = message;
  return {
    id: idOf(uid, folder),
    threadId: message.threadId || undefined,
    messageId: envelope.messageId || undefined,
    from: addressList(envelope.from),
    replyTo: addressList(envelope.replyTo) || undefined,
    to: addressList(envelope.to),
    cc: addressList(envelope.cc) || undefined,
    subject: envelope.subject || "",
    date: (message.internalDate || envelope.date || new Date(0)).toISOString(),
    text: (await messageText(client, uid, message.bodyStructure)).slice(0, textMax),
    attachments: hasAttachments(message.bodyStructure)
  };
}

/** A message as raw MIME, from the account's address (beside its name, when it has one). */
function composed(settings, { to, cc = [], subject, text, inReplyTo, attachments = [] }) {
  oneLineHeaders({ to, cc, inReplyTo: inReplyTo?.messageId });
  return mailSource({ from: senderOf(settings), to: list(to), cc: list(cc), subject: subject || "", text: text || "", inReplyTo: inReplyTo?.messageId || "", attachments });
}

/** A message sent through the account's SMTP, and kept in Sent where the server doesn't keep one itself. */
async function sendRaw(client, settings, raw, { to, cc = [] }) {
  const recipients = [...list(to), ...list(cc)];
  if (!recipients.length) throw new ConnectedAppError("An email needs someone to go to.");
  try {
    const transport = await smtpTransport(settings, settings.connecting);
    await transport.sendMail({ envelope: { from: settings.address, to: recipients }, raw });
  } catch (error) {
    throw sendTrouble(error, settings.smtp.host);
  }
  if (!keepsSent(settings)) {
    // It went: a copy Sent can't keep never answers as a failure, which would have it sent again. It's logged.
    try {
      const sent = await specialFolder(client, "sent", { required: false });
      if (sent) await client.append(sent, raw, ["\\Seen"]);
    } catch (error) {
      console.warn(`An email went out from ${settings.imap.host}'s account, but its copy couldn't be kept in Sent: ${error?.message || error}`);
    }
  }
}

// ---- Reading ----

/**
 * The uids Gmail's search words match, oldest first, and the folder they're in, opened: newer_than:Nd, is:unread, from:,
 * subject:, in:<folder> and words to find in the message, in the inbox unless in: names a folder. Gmail's own server
 * takes them whole.
 */
async function matching(client, settings, query) {
  let words = String(query || "");
  const take = (pattern) => {
    const found = pattern.exec(words);
    if (found) words = words.replace(found[0], " ");
    return found;
  };
  const inFolder = take(/in:("[^"]+"|\S+)/iu)?.[1].replace(/"/gu, "");
  const folder = inFolder && inFolder.toLowerCase() !== "inbox" ? await folderNamed(client, inFolder) : "INBOX";
  await client.mailboxOpen(folder, { readOnly: true });
  let criteria;
  if (settings.imap.host === "imap.gmail.com") {
    criteria = { gmraw: words.trim() || "in:inbox" };
  } else {
    const days = take(/newer_than:(\d+)d/iu);
    const unread = take(/is:unread/iu);
    const from = take(/from:("[^"]+"|\S+)/iu)?.[1].replace(/"/gu, "");
    const subject = take(/subject:("[^"]+"|\S+)/iu)?.[1].replace(/"/gu, "");
    const rest = words.replace(/\s+/gu, " ").trim();
    criteria = {
      ...(days ? { since: new Date(Date.now() - Number(days[1]) * 86400000) } : {}),
      ...(unread ? { seen: false } : {}),
      ...(from ? { from } : {}),
      ...(subject ? { subject } : {}),
      ...(rest ? { text: rest } : {})
    };
    if (!Object.keys(criteria).length) criteria = { all: true };
  }
  return { uids: (await client.search(criteria, { uid: true })) || [], folder };
}

/** Gmail's search words (`matching`), newest 10. */
export async function searchEmail(key, query = "") {
  return withMailbox(key, async (client, settings) => {
    const { uids, folder } = await matching(client, settings, query);
    return fetched(client, uids.slice(-SHOWN), folder);
  });
}

/**
 * The ids of the newest `most` messages Gmail's search words match (`matching`), for sorting them all by the words
 * (organise_email's query), and whether more match (`more`).
 */
export async function emailIds(key, query, most) {
  return withMailbox(key, async (client, settings) => {
    const { uids, folder } = await matching(client, settings, query);
    return { ids: uids.slice(-most).reverse().map((uid) => idOf(uid, folder)), more: uids.length > most };
  });
}

/**
 * The most emails one sort by search words takes, where fewer than organise_email's own (googleApps.js): none here, as
 * IMAP sorts a folder's matches in one command, by a range of their uids.
 */
export const sortMost = () => null;

/**
 * Words for the emails a sort by search words would leave as they are (googleApps.js): none yet, as an email account's
 * words, as matching reads them, have no "not flagged" or "not in a folder" (Gmail's own server takes Gmail's words, but
 * its labels are folders here), so starring or labelling by words here takes every match.
 */
export const unsortedWords = () => "";

/** The mail that arrived in the inbox since `since` (a Date), newest first, up to 10. */
export async function recentEmails(key, since) {
  return withMailbox(key, async (client) => {
    await client.mailboxOpen("INBOX", { readOnly: true });
    const uids = (await client.search({ since }, { uid: true })) || [];
    const found = await fetched(client, uids.slice(-SHOWN), "INBOX");
    return found.filter((message) => new Date(message.date) >= since).map(({ id, from, subject, date }) => ({ id, from, subject, date }));
  });
}

export async function readEmail(key, id) {
  return withMailbox(key, async (client) => {
    const { attachments: _attachments, ...email } = await readOne(client, id);
    return email;
  });
}

/**
 * The conversation a message belongs to, oldest first: Gmail's own thread where the server is Gmail's, else the messages
 * of the same subject (without Re: and Fwd:) in its folder and in Sent: its newest 20, and `incomplete` when there were
 * more, as Outlook's says.
 */
export async function readThread(key, id) {
  return withMailbox(key, async (client, settings) => {
    const first = await readOne(client, id, THREAD_TEXT_MAX);
    const subject = first.subject.replace(/^((re|fwd?|aw|sv):\s*)+/iu, "").trim();
    const places = [];
    // A message with no subject of its own (none, or just "Re:") is its own conversation: a search for "" finds all.
    if (!subject && !(first.threadId && settings.imap.host === "imap.gmail.com")) {
      return { subject: first.subject, messages: [{ id: first.id, from: first.from, to: first.to, date: first.date, text: first.text }] };
    }
    if (first.threadId && settings.imap.host === "imap.gmail.com") {
      places.push({ folder: await specialFolder(client, "all"), criteria: { threadId: first.threadId } });
    } else {
      places.push({ folder: placeOf(id).folder, criteria: { subject } });
      const sent = await specialFolder(client, "sent", { required: false });
      if (sent && sent !== placeOf(id).folder) places.push({ folder: sent, criteria: { subject } });
    }
    const messages = [];
    let found = 0;
    for (const { folder, criteria } of places) {
      await client.mailboxOpen(folder, { readOnly: true });
      const all = (await client.search(criteria, { uid: true })) || [];
      found += all.length;
      messages.push(...(await readMany(client, folder, all.slice(-THREAD_MOST), THREAD_TEXT_MAX)));
    }
    const ordered = messages.sort((a, b) => a.date.localeCompare(b.date)).slice(-THREAD_MOST);
    const alone = [{ id: first.id, from: first.from, to: first.to, date: first.date, text: first.text }];
    return { subject: first.subject, messages: ordered.length ? ordered : alone, ...(found > THREAD_MOST ? { incomplete: true } : {}) };
  });
}

/** Who the account is: its address, the one it sends as. */
export async function mailAccount(key) {
  const settings = settingsOf(key);
  const named = settings.name ? { name: settings.name } : {};
  return { address: settings.address, sendAs: [{ address: settings.address, ...named, default: true }] };
}

/** The mailbox's folders, as labels: each by its path, the special ones marked as the system's. */
export async function mailLabels(key) {
  return withMailbox(key, async (client) => (await client.list()).map((folder) => ({
    id: folder.path,
    name: folder.path,
    ...(folder.specialUse || folder.path.toUpperCase() === "INBOX" ? { system: true } : {})
  })));
}

export async function mailFilters() {
  throw new ConnectedAppError("An email account's filters live in its provider's own settings: IMAP doesn't show them to other programs.");
}

/**
 * What arrived in a folder (the inbox unless named) since `position` (the mail interface, D-256), oldest first, at most
 * `pageSize`: the position is the folder's UIDVALIDITY and the last uid handed out. No position starts now, with
 * nothing; a folder whose UIDVALIDITY changed answers `expired` and starts again now.
 */
export async function mailArrived(key, { mailbox = "INBOX", position = "", pageSize = ARRIVED_PAGE }) {
  return withMailbox(key, async (client) => {
    const missing = () => new ConnectedAppError(`There's no folder called ${mailbox} in this mailbox; its labels list shows them.`);
    const opened = await openFolder(client, mailbox, { readOnly: true }, missing);
    const validity = String(opened.uidValidity);
    // The newest uid: the one before the next, or, from a server that gives no next uid, the highest there.
    const next = Number(opened.uidNext);
    const newest = Number.isFinite(next) ? next - 1 : Math.max(0, ...((await client.search({ all: true }, { uid: true })) || []));
    const now = `${validity}|${Math.max(newest, 0)}`;
    if (!position) return { messages: [], position: now, more: false };
    const [kept, last] = String(position).split("|");
    if (!/^\d+$/u.test(String(last))) throw new ConnectedAppError("That isn't a position a mail read answered: start again with none.");
    if (kept !== validity) return { messages: [], position: now, more: false, expired: true };
    const size = Math.min(Math.max(Number(pageSize) || ARRIVED_PAGE, 1), ARRIVED_MOST);
    const uids = ((await client.search({ uid: `${Number(last) + 1}:*` }, { uid: true })) || []).filter((uid) => uid > Number(last)).sort((a, b) => a - b);
    const page = uids.slice(0, size);
    const messages = [];
    if (page.length) {
      for await (const message of client.fetch(page.join(","), { uid: true, envelope: true, flags: true, internalDate: true, threadId: true }, { uid: true })) {
        messages.push({
          id: idOf(message.uid, mailbox),
          threadId: message.threadId || "",
          from: addressList(message.envelope?.from),
          to: addressList(message.envelope?.to),
          subject: message.envelope?.subject || "",
          received: (message.internalDate || message.envelope?.date || new Date(0)).toISOString(),
          snippet: "",
          unread: !message.flags?.has("\\Seen")
        });
      }
    }
    messages.sort((a, b) => placeOf(a.id).uid - placeOf(b.id).uid);
    const lastUid = page.length ? page.at(-1) : Number(last);
    return { messages, position: `${validity}|${lastUid}`, more: uids.length > size };
  });
}

// ---- Drafts ----

/** The Drafts folder's newest `limit` drafts, newest first. */
export async function listDrafts(key, limit = DRAFTS_SHOWN) {
  return withMailbox(key, async (client) => {
    const drafts = await specialFolder(client, "drafts");
    await client.mailboxOpen(drafts, { readOnly: true });
    const uids = ((await client.search({ all: true }, { uid: true })) || []).slice(-Math.max(1, Number(limit) || DRAFTS_SHOWN));
    if (!uids.length) return [];
    const found = [];
    for await (const message of client.fetch(uids.join(","), { uid: true, envelope: true }, { uid: true })) {
      found.push({ id: idOf(message.uid, drafts), to: addressList(message.envelope?.to), subject: message.envelope?.subject || "", snippet: "" });
    }
    return found.reverse();
  });
}

export async function readDraft(key, id) {
  return withMailbox(key, async (client) => {
    const draft = await readOne(client, id, THREAD_TEXT_MAX);
    return { id: draft.id, to: draft.to, cc: draft.cc, subject: draft.subject, text: draft.text };
  });
}

/** A draft kept in the Drafts folder; its id is the one the server gives it. */
async function appendDraft(client, settings, message) {
  const drafts = await specialFolder(client, "drafts");
  const answer = await client.append(drafts, await composed(settings, message), ["\\Draft", "\\Seen"]);
  if (!answer?.uid) throw new ConnectedAppError("The draft was saved, but the server didn't say where: look in its Drafts folder.");
  return idOf(answer.uid, drafts);
}

export async function createDraft(key, { to = [], cc = [], subject, text, attachments = [] }) {
  return withMailbox(key, async (client, settings) => ({
    id: await appendDraft(client, settings, { to, cc, subject, text, attachments })
  }), { change: true });
}

/**
 * A draft's place, which must be in the Drafts folder: a draft's id is taken back from a bot or a script, and the same
 * calls on another folder's message would delete it, or send a stranger's email on as it is.
 */
async function draftPlace(client, id) {
  const place = placeOf(id);
  const drafts = await specialFolder(client, "drafts");
  if (place.folder !== drafts) throw new ConnectedAppError(`"${id}" isn't a draft: drafts are in ${drafts}, and their ids end in @${drafts}.`);
  return place;
}

/** Only what's given changes; the draft is written again whole, and the old one removed. */
export async function updateDraft(key, id, change) {
  return withMailbox(key, async (client, settings) => {
    const { uid, folder } = await draftPlace(client, id);
    const now = await readOne(client, id, TEXT_MAX);
    if (now.attachments && !change.attachments) {
      throw new ConnectedAppError("This draft has files, which a change here would lose: change it in the mail app, or give its files again.");
    }
    const { envelope } = (await client.fetchOne(String(uid), { uid: true, envelope: true }, { uid: true })) || {};
    const next = {
      to: change.to || peopleOf(envelope?.to),
      cc: change.cc || peopleOf(envelope?.cc),
      subject: change.subject ?? now.subject,
      text: change.text ?? now.text,
      inReplyTo: envelope?.inReplyTo ? { messageId: envelope.inReplyTo } : undefined,
      attachments: change.attachments || []
    };
    const made = await appendDraft(client, settings, next);
    await client.mailboxOpen(folder);
    await client.messageDelete(String(uid), { uid: true });
    return { id: made, subject: next.subject };
  }, { change: true });
}

export async function deleteDraft(key, id) {
  return withMailbox(key, async (client) => {
    const { uid, folder } = await draftPlace(client, id);
    await client.mailboxOpen(folder);
    await client.messageDelete(String(uid), { uid: true });
  }, { change: true });
}

/** A saved draft sent as it is (with its files), kept in Sent, and taken out of Drafts. */
export async function sendDraft(key, id) {
  return withMailbox(key, async (client, settings) => {
    const { uid, folder } = await draftPlace(client, id);
    await client.mailboxOpen(folder);
    const message = await client.fetchOne(String(uid), { uid: true, envelope: true, source: true }, { uid: true });
    if (!message) throw new ConnectedAppError(`There's no draft ${id} in this mailbox any more.`);
    const to = (message.envelope.to || []).map((entry) => entry.address);
    const cc = [...(message.envelope.cc || []), ...(message.envelope.bcc || [])].map((entry) => entry.address);
    await sendRaw(client, settings, withoutBcc(message.source), { to, cc });
    // It went: a draft Drafts can't let go of never answers as a failure, which would have it sent again. It's logged.
    try {
      await client.mailboxOpen(folder);
      await client.messageDelete(String(uid), { uid: true });
    } catch (error) {
      console.warn(`An email went out from ${settings.imap.host}'s account, but its draft couldn't be taken out of Drafts: ${error?.message || error}`);
    }
    return { id };
  }, { change: true });
}

// ---- Sending ----

/** A plain-text email from the person's own mail server, as they approved it; a reply names the message it answers. */
export async function sendEmail(key, { to, cc = [], subject, text, inReplyTo }) {
  return withMailbox(key, async (client, settings) => {
    await sendRaw(client, settings, await composed(settings, { to, cc, subject, text, inReplyTo }), { to, cc });
    return { id: "" };
  }, { change: true });
}

/** A forward as plain text: the person's note, then the original's headers and text; attachments aren't carried over. */
export async function forwardEmail(key, id, { to, note = "" }) {
  return withMailbox(key, async (client, settings) => {
    const original = await readOne(client, id);
    const text = [note, "", "---------- Forwarded message ----------", `From: ${original.from}`, `Date: ${original.date}`,
      `Subject: ${original.subject}`, `To: ${original.to}`, "", original.text].join("\n");
    const subject = /^fwd?:/iu.test(original.subject) ? original.subject : `Fwd: ${original.subject}`;
    await sendRaw(client, settings, await composed(settings, { to, subject, text }), { to });
    return { id: "", subject: original.subject, ...(original.attachments ? { attachmentsLeftOut: true } : {}) };
  }, { change: true });
}

// ---- Sorting and folders ----

/** Sorting one message, as organiseEmails sorts several. */
export async function organiseEmail(key, id, args) {
  const { ids } = await organiseEmails(key, [id], args);
  return { id: ids[0] };
}

/**
 * Sorting messages, each action and with undo its reverse: archive (to Archive, or Gmail's All Mail), bin (to Trash),
 * spam (to Junk), mark_read (seen), star (flagged), move (to a folder; undo, back to the inbox), label (a copy in a
 * folder; undo, the copy taken out). A move gives a message a new id in its new folder, which is answered.
 */
export async function organiseEmails(key, ids, { action, undo = false, label }) {
  return withMailbox(key, async (client) => {
    const byFolder = new Map();
    for (const id of ids) {
      const { uid, folder } = placeOf(id);
      byFolder.set(folder, [...(byFolder.get(folder) || []), uid]);
    }
    // Where the messages go, found once however many folders they come from.
    let destinationOf = null;
    const target = () => (destinationOf ??= whereTo());
    const whereTo = async () => {
      if (action === "bin") return specialFolder(client, "trash");
      if (action === "spam") return specialFolder(client, "junk");
      if (action === "archive") return (await specialFolder(client, "archive", { required: false })) || specialFolder(client, "all");
      if (action === "move" || action === "label") return folderNamed(client, label);
      throw new ConnectedAppError(`An email account can't ${action}.`);
    };
    const answered = [];
    for (const [folder, uids] of byFolder) {
      await client.mailboxOpen(folder);
      const range = uids.join(",");
      if (action === "mark_read" || action === "star") {
        const flag = action === "mark_read" ? "\\Seen" : "\\Flagged";
        await (undo ? client.messageFlagsRemove(range, [flag], { uid: true }) : client.messageFlagsAdd(range, [flag], { uid: true }));
        answered.push(...uids.map((uid) => idOf(uid, folder)));
        continue;
      }
      if (action === "label" && undo) {
        // Undone by the id the label answered (the message's own): its copy in the label's folder is the one with its
        // Message-ID there, never the message of the same uid, which is another.
        const messageIds = [];
        for await (const message of client.fetch(range, { uid: true, envelope: true }, { uid: true })) {
          if (!message.envelope?.messageId) throw new ConnectedAppError(`Email ${idOf(message.uid, folder)} has no Message-ID, so its copy can't be told apart: take it out of the folder in the mail app.`);
          messageIds.push(message.envelope.messageId);
        }
        const copies = await target();
        await client.mailboxOpen(copies);
        const found = [...(await uidsByMessageId(client, messageIds)).values()].flat();
        if (found.length) await client.messageDelete(found.join(","), { uid: true });
        answered.push(...uids.map((uid) => idOf(uid, folder)));
        continue;
      }
      const destination = undo ? "INBOX" : await target();
      if (action === "label") {
        await client.messageCopy(range, destination, { uid: true });
        answered.push(...uids.map((uid) => idOf(uid, folder)));
        continue;
      }
      // Each message's Message-ID first: a server without UIDPLUS says nothing of where a moved one went, and its old
      // number in the new folder is another message's.
      const messageIds = new Map();
      for await (const message of client.fetch(range, { uid: true, envelope: true }, { uid: true })) messageIds.set(message.uid, message.envelope?.messageId || "");
      const done = await client.messageMove(range, destination, { uid: true });
      const moved = done?.uidMap instanceof Map ? new Map(done.uidMap) : new Map();
      const unknown = uids.filter((uid) => !moved.has(uid));
      if (unknown.length) {
        await client.mailboxOpen(destination, { readOnly: true });
        const found = await uidsByMessageId(client, unknown.map((uid) => messageIds.get(uid)));
        for (const uid of unknown) {
          const there = found.get(messageIds.get(uid));
          if (there?.length) moved.set(uid, Math.max(...there));
        }
      }
      answered.push(...uids.map((uid) => (moved.has(uid) ? idOf(moved.get(uid), destination) : null)).filter(Boolean));
    }
    return { ids: answered };
  }, { change: true });
}

export async function createLabel(key, name) {
  return withMailbox(key, async (client) => {
    const made = await client.mailboxCreate(String(name));
    return { id: made?.path || String(name), name: made?.path || String(name) };
  }, { change: true });
}

export async function renameLabel(key, name, newName) {
  return withMailbox(key, async (client) => {
    const renamed = await client.mailboxRename(await folderNamed(client, name), String(newName));
    return { id: renamed?.newPath || String(newName), name: renamed?.newPath || String(newName) };
  }, { change: true });
}

/** A folder deleted only while it's empty: IMAP deletes a folder's messages with it, which Gmail's labels never do. */
export async function deleteLabel(key, name) {
  return withMailbox(key, async (client) => {
    const folder = await folderNamed(client, name);
    const { messages = 0 } = await client.status(folder, { messages: true });
    if (messages > 0) throw new ConnectedAppError(`${folder} still has ${messages} email${messages === 1 ? "" : "s"}, which deleting it would delete too: move them out first.`);
    await client.mailboxDelete(folder);
  }, { change: true });
}
