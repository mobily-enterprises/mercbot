// A stand-in for an IMAP server as imapflow's client reaches it, and for an SMTP transport as nodemailer's: a mailbox in
// memory (folders with their special use, messages with uids, flags, an envelope and their text), answering the calls an
// Email account's provider makes (imapApps.js), each search's criteria and each message sent kept for the test to read.
// `mailbox.Client` and `mailbox.createTransport` take the libraries' places; `mailbox.resolve` the name lookup's.
// `commands` keeps the name of every call made of a client, in turn, so a test sees how often the server was asked.
// `failing` makes the server fail as imapflow says it did: `{ command, error }` throws `error` at that call of a client
// ("connect" for the sign-in), each time it's made; `smtpError` is thrown by the SMTP transport's send.
// A search's `since` finds by day, as imapflow asks it of a server (SINCE and a date, the moment's time left out, by UTC),
// so it finds the whole of that day's mail. A message's text may be kept as a server keeps it, `encoding` (base64,
// quoted-printable) in `charset` (latin1 or utf-8): a fetch of its body part answers those bytes, as IMAP does, and its
// structure names both.

/** A message's headers from its raw source, as far as a test's own messages need. */
function headersOf(source) {
  const head = String(source).split(/\r?\n\r?\n/u)[0].replace(/\r?\n[ \t]+/gu, " ");
  const headers = {};
  for (const line of head.split(/\r?\n/u)) {
    const at = line.indexOf(":");
    if (at > 0) headers[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return headers;
}
const addresses = (text) => String(text || "").split(",").map((part) => part.trim()).filter(Boolean)
  .map((part) => {
    const [, name, address] = /^(?:"?([^"<]*?)"?\s*)?<([^>]+)>$/u.exec(part) || [null, "", part];
    return { name: name || "", address };
  });

/**
 * @param {{ folders?: Array<{ path: string, specialUse?: string }>, uidValidity?: number, uidPlus?: boolean }} [options]
 *   `uidValidity`, what each folder answers as its UIDVALIDITY (7); `uidPlus: false`, a server without UIDPLUS
 */
export function fakeMailbox({ folders = [], uidValidity = 7, uidPlus = true } = {}) {
  const boxes = new Map();
  const searched = [];
  const sent = [];
  const connected = [];
  const commands = [];
  const box = (path) => {
    const found = boxes.get(path);
    // As imapflow throws a server's NO: "Command failed", with the server's own words beside it.
    if (!found) throw Object.assign(new Error("Command failed"), { responseStatus: "NO", responseText: `[NONEXISTENT] Mailbox doesn't exist: ${path}` });
    return found;
  };
  const make = (path, specialUse) => boxes.set(path, { path, name: path.split("/").pop(), specialUse, uidValidity, uidNext: 1, messages: [] });
  make("INBOX");
  for (const folder of folders) make(folder.path, folder.specialUse);

  /** A message put in a folder: from fields (a test's own) or a raw source (what the provider appends). */
  function put(path, fields) {
    const target = box(path);
    const headers = fields.source ? headersOf(fields.source) : {};
    const message = {
      uid: target.uidNext++,
      flags: new Set(fields.flags || []),
      internalDate: fields.date ? new Date(fields.date) : new Date("2026-12-04T10:00:00Z"),
      envelope: {
        subject: fields.subject ?? headers.subject ?? "",
        from: fields.from ? addresses(fields.from) : addresses(headers.from),
        to: fields.to ? addresses(fields.to) : addresses(headers.to),
        cc: addresses(fields.cc ?? headers.cc),
        bcc: addresses(fields.bcc ?? headers.bcc),
        replyTo: [],
        messageId: fields.messageId ?? headers["message-id"] ?? "",
        date: fields.date ? new Date(fields.date) : new Date("2026-12-04T10:00:00Z")
      },
      text: fields.text ?? (fields.source ? String(fields.source).split(/\r?\n\r?\n/u).slice(1).join("\n\n") : ""),
      html: fields.html || "",
      attachment: Boolean(fields.attachment),
      encoding: fields.encoding || "",
      charset: fields.charset || "utf-8",
      threadId: fields.threadId || "",
      source: fields.source || Buffer.from(`Subject: ${fields.subject || ""}\r\n\r\n${fields.text || ""}`)
    };
    target.messages.push(message);
    return message;
  }

  const uidsOf = (range) => String(range).split(",").map(Number);
  const structureOf = (message) => {
    const parts = [];
    const kept = { encoding: message.encoding || "7bit", parameters: { charset: message.charset } };
    if (message.text) parts.push({ type: "text/plain", part: "1", ...kept });
    if (message.html) parts.push({ type: "text/html", part: String(parts.length + 1), ...kept });
    if (message.attachment) parts.push({ type: "application/pdf", part: String(parts.length + 1), disposition: "attachment" });
    return parts.length === 1 ? { ...parts[0], part: undefined } : { type: "multipart/mixed", childNodes: parts };
  };
  const shaped = (message, query) => ({
    uid: message.uid,
    ...(query.envelope ? { envelope: message.envelope } : {}),
    ...(query.flags ? { flags: new Set(message.flags) } : {}),
    ...(query.internalDate ? { internalDate: message.internalDate } : {}),
    ...(query.bodyStructure ? { bodyStructure: structureOf(message) } : {}),
    ...(query.threadId ? { threadId: message.threadId || undefined } : {}),
    ...(query.source ? { source: message.source } : {}),
    ...(query.bodyParts ? { bodyParts: new Map(query.bodyParts.map((asked) => [asked.key ?? asked, partBytes(message, asked.key ?? asked, asked.maxLength)])) } : {})
  });
  /** A body part's bytes as the server keeps them: "1" the first text part, "2" the HTML after a plain one; encoded. */
  const partBytes = (message, key, maxLength = Infinity) => {
    const text = key === "1" ? (message.text || message.html) : message.html;
    const bytes = Buffer.from(text || "", message.charset === "latin1" ? "latin1" : "utf8");
    const kept = message.encoding === "base64"
      ? Buffer.from(bytes.toString("base64").replace(/.{76}/gu, "$&\r\n"))
      : message.encoding === "quoted-printable"
        ? Buffer.from([...bytes].map((byte) => (byte > 126 || byte === 61 ? `=${byte.toString(16).toUpperCase().padStart(2, "0")}` : String.fromCharCode(byte))).join(""), "latin1")
        : bytes;
    return kept.subarray(0, maxLength);
  };
  // As IMAP has it, n:* takes in the newest message even when its uid is below n: "*" is always the largest uid.
  const matches = (message, criteria, newest) => Object.entries(criteria).every(([name, value]) => {
    if (name === "all") return true;
    if (name === "since") return message.internalDate.toISOString().slice(0, 10) >= value.toISOString().slice(0, 10);
    if (name === "seen") return message.flags.has("\\Seen") === value;
    if (name === "from") return message.envelope.from.some((entry) => `${entry.name} ${entry.address}`.toLowerCase().includes(String(value).toLowerCase()));
    if (name === "subject") return message.envelope.subject.toLowerCase().includes(String(value).toLowerCase());
    if (name === "text") return `${message.envelope.subject} ${message.text}`.toLowerCase().includes(String(value).toLowerCase());
    if (name === "threadId") return message.threadId === value;
    // SEARCH HEADER matches a substring of the field, case-insensitively (RFC 3501), as a real server does: a search for
    // one Message-ID also finds a longer one holding it.
    if (name === "header") return Object.entries(value).every(([header, wanted]) => header.toLowerCase() === "message-id" && message.envelope.messageId.toLowerCase().includes(String(wanted).toLowerCase()));
    if (name === "gmraw") return true;
    if (name === "or") return value.some((entry) => matches(message, entry, newest));
    if (name === "uid") return message.uid >= Number(String(value).split(":")[0]) || message.uid === newest;
    return false;
  });

  class Client {
    constructor(options) {
      this.options = options;
      this.open = null;
      connected.push(options);
    }

    async connect() {}

    async logout() {}

    async list() {
      return [...boxes.values()].map(({ path, name, specialUse }) => ({ path, name, specialUse }));
    }

    async mailboxOpen(path) {
      this.open = box(path);
      return { path, uidValidity: BigInt(this.open.uidValidity), uidNext: this.open.uidNext, exists: this.open.messages.length };
    }

    async search(criteria) {
      searched.push({ folder: this.open.path, criteria });
      const newest = Math.max(0, ...this.open.messages.map((message) => message.uid));
      return this.open.messages.filter((message) => matches(message, criteria, newest)).map((message) => message.uid).sort((a, b) => a - b);
    }

    async *fetch(range, query) {
      for (const uid of uidsOf(range)) {
        const message = this.open.messages.find((entry) => entry.uid === uid);
        if (message) yield shaped(message, query);
      }
    }

    async fetchOne(uid, query) {
      const message = this.open.messages.find((entry) => entry.uid === Number(uid));
      return message ? shaped(message, query) : false;
    }

    async download(uid, part) {
      const message = this.open.messages.find((entry) => entry.uid === Number(uid));
      const plainFirst = Boolean(message.text);
      const text = part === "1" ? (plainFirst ? message.text : message.html) : message.html;
      return { meta: {}, content: (async function* stream() { yield Buffer.from(text || ""); })() };
    }

    async append(path, source, flags) {
      return { destination: path, uid: put(path, { source, flags }).uid };
    }

    async messageMove(range, destination) {
      const uidMap = new Map();
      for (const uid of uidsOf(range)) {
        const at = this.open.messages.findIndex((entry) => entry.uid === uid);
        if (at < 0) continue;
        const [message] = this.open.messages.splice(at, 1);
        const target = box(destination);
        const moved = { ...message, uid: target.uidNext++ };
        target.messages.push(moved);
        uidMap.set(uid, moved.uid);
      }
      // A server without UIDPLUS says nothing of where a moved message went.
      return uidPlus ? { destination, uidMap } : { destination };
    }

    async messageCopy(range, destination) {
      const uidMap = new Map();
      for (const uid of uidsOf(range)) {
        const message = this.open.messages.find((entry) => entry.uid === uid);
        const target = box(destination);
        const copy = { ...message, flags: new Set(message.flags), uid: target.uidNext++ };
        target.messages.push(copy);
        uidMap.set(uid, copy.uid);
      }
      return { destination, uidMap };
    }

    async messageFlagsAdd(range, flags) {
      for (const message of this.open.messages) if (uidsOf(range).includes(message.uid)) for (const flag of flags) message.flags.add(flag);
      return true;
    }

    async messageFlagsRemove(range, flags) {
      for (const message of this.open.messages) if (uidsOf(range).includes(message.uid)) for (const flag of flags) message.flags.delete(flag);
      return true;
    }

    async messageDelete(range) {
      this.open.messages = this.open.messages.filter((message) => !uidsOf(range).includes(message.uid));
      return true;
    }

    async status(path) {
      return { path, messages: box(path).messages.length };
    }

    async mailboxCreate(path) {
      make(path);
      return { path, created: true };
    }

    async mailboxRename(path, newPath) {
      const found = box(path);
      boxes.delete(path);
      boxes.set(newPath, { ...found, path: newPath, name: newPath });
      return { path, newPath };
    }

    async mailboxDelete(path) {
      box(path);
      boxes.delete(path);
      return { path };
    }
  }

  for (const name of Object.getOwnPropertyNames(Client.prototype).filter((entry) => entry !== "constructor")) {
    const call = Client.prototype[name];
    Client.prototype[name] = function counted(...args) {
      commands.push(name);
      if (stand.failing?.command === name) throw stand.failing.error;
      return call.apply(this, args);
    };
  }

  const createTransport = (options) => ({
    verify: async () => true,
    sendMail: async (message) => {
      if (stand.smtpError) throw stand.smtpError;
      sent.push({ ...message, options });
      return { messageId: `<sent-${sent.length}@test>` };
    }
  });

  const stand = {
    Client,
    createTransport,
    resolve: async () => "203.0.113.9",
    put,
    folder: (path) => box(path),
    searched,
    sent,
    connected,
    commands,
    failing: null,
    smtpError: null
  };
  return stand;
}
