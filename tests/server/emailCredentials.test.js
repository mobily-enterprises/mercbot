import assert from "node:assert/strict";
import test from "node:test";
import { imapClient, mailProblem, smtpTransport } from "../../packages/account/src/server/mailServers.js";
import { publicHost } from "../../packages/account/src/server/publicAddress.js";
import { CREDENTIALS_REFUSED, testCredentials } from "../../packages/integrations/src/server/credentials.js";
import { EMAIL_PRESETS, createEmailCredentials } from "../../packages/integrations/src/server/emailCredentials.js";
import { moduleClock } from "../support/moduleClock.mjs";
import emailPlugin from "../../plugins/email/plugin.json" with { type: "json" };

// Email from any provider (plan item 14): an address and an app password, the servers filled in for the common
// providers, Microsoft's addresses pointed to Outlook; saving signs in to both servers; the Test button signs in, sends
// a test message to the address and looks for it in the inbox, step by step (at most five an account in ten minutes, on the
// test database: typedCredentials.integration.test.js). The
// mail libraries and the name lookup are stand-ins answering as theirs do, each use kept; no test reaches the network.
// The test's pauses between looks for its message pass on a clock the test moves (moduleClock), at their real length.

/** The servers as the libraries reach them: `imap` and `smtp` say how each answers. */
function servers({ imap = "ok", smtp = "ok", arrivesAfter = 1 } = {}) {
  const used = { imap: [], smtp: [], sent: [], looks: 0, resolved: [] };
  class Client {
    constructor(options) {
      this.options = options;
      used.imap.push(options);
    }

    async connect() {
      if (imap === "silent") throw Object.assign(new Error("connect ETIMEDOUT 203.0.113.9:993"), { code: "ETIMEDOUT" });
      if (imap === "refused") throw Object.assign(new Error("Command failed"), { authenticationFailed: true, responseText: "[AUTHENTICATIONFAILED] Invalid credentials" });
      if (imap === "app-password") throw Object.assign(new Error("Command failed"), { authenticationFailed: true, responseText: "Application-specific password required" });
    }

    async mailboxOpen() {}

    async search({ subject }) {
      used.looks += 1;
      return used.looks >= arrivesAfter && used.sent.some((message) => message.subject === subject) ? [42] : [];
    }

    async logout() {}
  }
  const createTransport = (options) => {
    used.smtp.push(options);
    return {
      verify: async () => {
        if (smtp === "refused") throw Object.assign(new Error("Invalid login"), { code: "EAUTH", response: "535-5.7.8 Username and Password not accepted" });
        if (smtp === "silent") throw Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" });
        return true;
      },
      sendMail: async (message) => used.sent.push(message)
    };
  };
  const resolve = async (host) => {
    used.resolved.push(host);
    return "203.0.113.9";
  };
  const kind = createEmailCredentials({ connecting: { resolve, Client, createTransport } });
  return { kind, used };
}

const typed = (extra = {}) => ({ address: " Pat@Gmail.com ", password: "abcd efgh ijkl mnop", ...extra });

test("the servers are filled in for the common providers and checked when typed; Microsoft's addresses go to Outlook", () => {
  const { kind } = servers();
  assert.deepEqual(kind.normalize(typed()), {
    address: "pat@gmail.com", password: "abcd efgh ijkl mnop", username: "pat@gmail.com", imapHost: "imap.gmail.com", imapPort: "993", smtpHost: "smtp.gmail.com", smtpPort: "465"
  });
  // iCloud signs in to IMAP with the name part, and to SMTP with the whole address (on 587, STARTTLS).
  const icloud = kind.normalize({ address: "pat@icloud.com", password: "x" });
  assert.deepEqual([icloud.username, icloud.imapHost, icloud.smtpHost, icloud.smtpPort], ["pat", "imap.mail.me.com", "smtp.mail.me.com", "587"]);
  const own = kind.normalize({ address: "pat@shop.example", password: "x", imapHost: "Mail.Shop.Example", smtpHost: "smtp.shop.example", smtpPort: "587" });
  assert.deepEqual([own.imapHost, own.imapPort, own.smtpPort], ["mail.shop.example", "993", "587"]);

  const microsoft = {
    code: "integrations_email_microsoft",
    message: "Microsoft's mailboxes don't take passwords from mail programs any more: connect Outlook instead, in Connect accounts."
  };
  assert.throws(() => kind.normalize({ address: "pat@outlook.com", password: "x" }), microsoft);
  assert.throws(() => kind.normalize({ address: "pat@hotmail.co.uk", password: "x" }), microsoft);
  assert.throws(() => kind.normalize({ address: "pat@shop.example", password: "x" }), {
    code: "integrations_email_server_missing",
    message: "Give the incoming (IMAP) server's name: your provider's help lists it (\"How to set it up\")."
  });
  assert.throws(() => kind.normalize({ address: "pat@shop.example", password: "x", imapHost: "https://mail.shop.example", smtpHost: "smtp.shop.example" }), {
    code: "integrations_email_server_invalid",
    message: "The incoming (IMAP) server is a name such as mail.example.com."
  });
  assert.throws(() => kind.normalize({ address: "pat@shop.example", password: "x", imapHost: "mail.shop.example", smtpHost: "smtp.shop.example", smtpPort: "25" }), {
    code: "integrations_email_port_invalid",
    message: "The outgoing (SMTP) server's port is 465 or 587: Mercbot uses encrypted connections only."
  });
  assert.throws(() => kind.normalize({ address: "pat", password: "x" }), {
    code: "integrations_email_address_invalid",
    message: "Give your whole email address, such as pat@example.com."
  });
});

test("saving signs in to both servers at the checked address, by name for the certificate, encrypted only", async () => {
  const { kind, used } = servers();
  const values = kind.normalize(typed());
  assert.deepEqual(await kind.check({ values }), { label: "pat@gmail.com", matched: [], unmatched: [], more: false });
  assert.deepEqual(used.resolved, ["imap.gmail.com", "smtp.gmail.com"]);
  const [imap] = used.imap;
  assert.deepEqual([imap.host, imap.servername, imap.port, imap.secure, imap.doSTARTTLS, imap.auth.user], ["203.0.113.9", "imap.gmail.com", 993, true, false, "pat@gmail.com"]);
  const [smtp] = used.smtp;
  assert.deepEqual([smtp.host, smtp.tls.servername, smtp.port, smtp.secure, smtp.requireTLS], ["203.0.113.9", "smtp.gmail.com", 465, true, false]);
  const icloud = servers();
  await icloud.kind.check({ values: icloud.kind.normalize({ address: "pat@icloud.com", password: "x" }) });
  assert.deepEqual([icloud.used.smtp[0].secure, icloud.used.smtp[0].requireTLS, icloud.used.smtp[0].auth.user], [false, true, "pat@icloud.com"]);

  // A password turned down is refused in words, as such.
  const refused = servers({ imap: "refused" });
  await assert.rejects(refused.kind.check({ values: refused.kind.normalize(typed()) }), {
    code: CREDENTIALS_REFUSED,
    message: "imap.gmail.com didn't take that address and password. Use an app password, made for Mercbot (\"How to set it up\" says how)."
  });
  // The key is the settings, made with no request.
  const before = used.imap.length;
  assert.deepEqual(JSON.parse((await kind.mint(values)).access).imap, { host: "imap.gmail.com", port: 993 });
  assert.equal(used.imap.length, before);
});

test("a name typed is kept on one line and sent beside the address; the address alone signs in", async () => {
  const { kind, used } = servers();
  const values = kind.normalize(typed({ name: "  Pat\r\nSmith " }));
  assert.equal(values.name, "Pat Smith");
  const settings = JSON.parse((await kind.mint(values)).access);
  assert.deepEqual([settings.name, settings.address, settings.username], ["Pat Smith", "pat@gmail.com", "pat@gmail.com"]);
  await kind.test(values);
  assert.deepEqual([used.sent[0].from, used.sent[0].to], [{ name: "Pat Smith", address: "pat@gmail.com" }, "pat@gmail.com"]);
});

/**
 * Runs the Test button's test to its end on `clock`, passing each pause between looks at its real length: answers the
 * test's result, and each pause's length as the clock saw it pass (still waiting a moment before it, over at it).
 */
async function tested(clock, kind, values) {
  let result = null;
  const testing = kind.test(values).then((answer) => (result = answer));
  const pauses = [];
  for (;;) {
    // A turn of the event loop at a time, until the test either ends or begins a pause.
    while (!result && !clock.timeouts()) await new Promise((resolve) => setImmediate(resolve));
    if (result) break;
    const began = clock.now();
    assert.equal((await clock.passTimeout(1999)).length, 1, "still pausing a moment before two seconds");
    await clock.advance(1);
    pauses.push(clock.now() - began);
  }
  return { answer: await testing, pauses };
}

test("the test says each step, sends one message to the address and finds it in the inbox, on its own clock", async (context) => {
  const clock = moduleClock(context, "integrations/src/server/emailCredentials.js");
  const { kind, used } = servers({ arrivesAfter: 2 });
  const { answer, pauses } = await tested(clock, kind, kind.normalize(typed()));
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.steps.map((step) => [step.id, step.ok]), [["read", true], ["send", true], ["sent", true], ["received", true]]);
  assert.deepEqual([used.sent.length, used.sent[0].to, used.sent[0].from], [1, "pat@gmail.com", "pat@gmail.com"]);
  assert.match(used.sent[0].subject, /^Mercbot test [0-9a-f]{8}$/u);
  assert.deepEqual([used.looks, pauses], [2, [2000]], "one pause of two seconds before the second look, on the test's clock");
  assert.deepEqual(answer.steps.map((step) => step.words), [
    "Signed in to imap.gmail.com to read your mail.",
    "Signed in to smtp.gmail.com to send.",
    "Sent a test message to pat@gmail.com.",
    "It arrived in your inbox: Mercbot can send and receive your email."
  ]);
});

test("the test looks for its message for twelve seconds, every two, and then says to look for it later", async (context) => {
  const clock = moduleClock(context, "integrations/src/server/emailCredentials.js");
  const late = servers({ arrivesAfter: 99 });
  const { answer: waiting, pauses } = await tested(clock, late.kind, late.kind.normalize(typed()));
  assert.deepEqual([waiting.ok, waiting.steps[3].ok], [true, false]);
  assert.equal(waiting.steps[3].words, "It hasn't reached your inbox yet. Look for it there in a minute, and in Spam: sending works either way.");
  // Looks at 0, 2, 4 … 12 seconds on the test's clock: seven looks, with a pause between each, none after the last.
  assert.deepEqual([late.used.looks, pauses, clock.now()], [7, Array(6).fill(2000), 12000]);
});

test("a test stops at the first step that fails, naming it in words", async () => {
  const reading = servers({ imap: "app-password" });
  const read = await reading.kind.test(reading.kind.normalize(typed()));
  assert.deepEqual(read.steps.map((step) => [step.id, step.ok]), [["read", false]]);
  assert.equal(read.steps[0].words, "imap.gmail.com wants an app password, not your account's own password. \"How to set it up\" says how to make one.");
  assert.equal(reading.used.sent.length, 0);

  const sending = servers({ smtp: "refused" });
  const sent = await sending.kind.test(sending.kind.normalize(typed()));
  assert.deepEqual(sent.steps.map((step) => [step.id, step.ok]), [["read", true], ["send", false]]);
  assert.deepEqual(sent.steps.map((step) => step.words), [
    "Signed in to imap.gmail.com to read your mail.",
    "smtp.gmail.com didn't take that address and password. Use an app password, made for Mercbot (\"How to set it up\" says how)."
  ]);
});

test("a server that doesn't answer is said to be out of reach, never a password turned down", async () => {
  const reading = servers({ imap: "silent" });
  await assert.rejects(reading.kind.check({ values: reading.kind.normalize(typed()) }), {
    code: "integrations_email_imap_failed",
    message: "imap.gmail.com didn't answer on that port: check the server's name and port."
  });
  const sending = servers({ smtp: "silent" });
  await assert.rejects(sending.kind.check({ values: sending.kind.normalize(typed()) }), {
    code: "integrations_email_smtp_failed",
    message: "smtp.gmail.com didn't answer on that port: check the server's name and port."
  });
});

// The limit of five tests an account in ten minutes is counted in PostgreSQL, for every server alike:
// typedCredentials.integration.test.js.
test("only an app with a test can be tested: another is refused before any test is counted", async () => {
  const parts = {
    accounts: { manageableAccount: async (id) => ({ id, pluginId: "sedna" }) },
    pluginOf: (id) => ({ id, name: id, credentials: { kind: id, fields: [{ id: "address", label: "Email address" }, { id: "password", label: "App password" }] } }),
    credentialKinds: { sedna: { normalize: (values) => values } },
    // Never reached: the count is the database's, and a refused test makes none.
    tests: null
  };
  await assert.rejects(testCredentials(parts, "9", typed(), {}), {
    statusCode: 409,
    code: "integrations_credentials_untestable",
    message: "sedna has no test: save the credentials to check them."
  });
});

test("a home's own credentials are tested only by its owners and admins: a member is refused before anything is counted or reached", async () => {
  const { kind, used } = servers();
  const parts = {
    // The member added it before an owner made it the home's: they may change it, but its credentials are the home's.
    accounts: { manageableAccount: async (id) => ({ id, pluginId: "email" }) },
    pluginOf: (id) => ({ id, name: "Email", credentials: { kind: id, home: true, fields: [{ id: "address", label: "Email address" }, { id: "password", label: "App password" }] } }),
    credentialKinds: { email: kind },
    // Never reached: refused before any test is counted.
    tests: null
  };
  const member = { context: { permissions: [] } };
  await assert.rejects(testCredentials(parts, "7", typed(), member), {
    statusCode: 403,
    code: "integrations_home_app_forbidden",
    message: "Only the home's owners and admins can enter Email's credentials: they're the whole home's."
  });
  assert.deepEqual([used.imap.length, used.smtp.length], [0, 0], "no server was reached");
});

test("only someone who may change an account tests it: anyone else is refused before a server is reached", async () => {
  const { kind, used } = servers();
  const refused = Object.assign(new Error("Only the person who added this account and the home's owners and admins can change it."), {
    statusCode: 403,
    code: "integrations_account_manage_forbidden"
  });
  const parts = {
    // The accounts service answers who may change an account (accounts.js manageableAccount); a reach alone isn't enough.
    accounts: { manageableAccount: async () => { throw refused; }, reachableAccount: async (id) => ({ id, pluginId: "email" }) },
    pluginOf: (id) => ({ id, name: id, credentials: { kind: id, fields: [{ id: "address", label: "Email address" }, { id: "password", label: "App password" }] } }),
    credentialKinds: { email: kind }
  };
  await assert.rejects(testCredentials(parts, "8", typed(), {}), { statusCode: 403, code: "integrations_account_manage_forbidden" });
  assert.deepEqual([used.imap.length, used.smtp.length], [0, 0], "no server was reached");
});

test("what went wrong reaching a mail server is said in words, never as a bare code", () => {
  assert.equal(mailProblem({ code: "PRIVATE_ADDRESS" }, "mail.internal"), "mail.internal isn't an address on the internet, so Mercbot doesn't connect to it.");
  for (const code of ["ENOTFOUND", "HOST_NOT_FOUND"]) {
    assert.equal(mailProblem({ code }, "mail.nowhere.example"), "mail.nowhere.example couldn't be found: check the server's name.", code);
  }
  assert.equal(mailProblem({ code: "EAUTH", response: "534-5.7.9 Application-specific password required" }, "smtp.gmail.com"),
    "smtp.gmail.com wants an app password, not your account's own password. \"How to set it up\" says how to make one.");
  assert.equal(mailProblem({ responseText: "IMAP access is disabled for your domain" }, "imap.shop.example"),
    "imap.shop.example has IMAP switched off for this account: turn it on in its settings.");
  assert.equal(mailProblem({ message: "unable to verify the first certificate" }, "mail.shop.example"),
    "mail.shop.example didn't show a valid certificate for its name, so Mercbot didn't send the password.");
  assert.equal(mailProblem({ code: "ETIMEDOUT", message: "connect ETIMEDOUT" }, "mail.shop.example"), "mail.shop.example didn't answer on that port: check the server's name and port.");
  // Anything else is the server's own words, cut short.
  assert.equal(mailProblem({ response: "554 5.7.1 Relay denied" }, "smtp.shop.example"), "smtp.shop.example refused: 554 5.7.1 Relay denied");
  assert.equal(mailProblem({ message: "x".repeat(300) }, "smtp.shop.example"), `smtp.shop.example refused: ${"x".repeat(200)}`);
  assert.equal(mailProblem(null, "smtp.shop.example"), "smtp.shop.example refused: no reason given");
});

// A port that takes no encryption the way Mercbot asks (TLS at once on 993 and 465, STARTTLS on 143 and 587): the
// person is told to check the port, never the encryption library's own words.
test("a port that doesn't start an encrypted connection as asked says to check the port, never the library's words", () => {
  for (const error of [
    { code: "ESOCKET", message: "write EPROTO 40C8A2E1:error:0A00010B:SSL routines:ssl3_get_record:wrong version number:../deps/openssl/openssl/ssl/record/ssl3_record.c:354:" },
    { code: "ETLS", message: "Error initiating TLS: Server does not support STARTTLS" },
    { code: "ERR_SSL_WRONG_VERSION_NUMBER", message: "C0B8:error:0A00010B:SSL routines::wrong version number" }
  ]) {
    assert.equal(mailProblem(error, "mail.shop.example"), "mail.shop.example didn't start an encrypted connection on that port: check the port your provider's help gives.", error.code);
  }
});

test("a server of one's own signs in to SMTP with the username typed; only iCloud's takes the whole address there", async () => {
  const kind = createEmailCredentials({ connecting: {} });
  const smtpUser = async (values) => JSON.parse((await kind.mint(kind.normalize(values))).access).smtp.username;
  assert.equal(await smtpUser({ address: "pat@shop.example", username: "pat", password: "x", imapHost: "mail.shop.example", smtpHost: "smtp.shop.example", smtpPort: "587" }), "pat");
  assert.equal(await smtpUser({ address: "pat@icloud.com", password: "x" }), "pat@icloud.com");
});

test("a mail server inside Mercbot's own network is never connected to, by address or by a name that leads there", async () => {
  const made = [];
  class Client {
    constructor(options) {
      made.push(options);
    }

    async connect() {}
  }
  const createTransport = (options) => made.push(options);
  const settings = (host) => ({ imap: { host, port: 993 }, smtp: { host, port: 465 }, username: "pat", password: "x" });
  for (const host of ["10.0.0.1", "169.254.169.254", "[::1]", "localhost"]) {
    await assert.rejects(publicHost(host), { code: "PRIVATE_ADDRESS" }, host);
    await assert.rejects(imapClient(settings(host), { Client }), { code: "PRIVATE_ADDRESS" }, host);
    await assert.rejects(smtpTransport(settings(host), { createTransport }), { code: "PRIVATE_ADDRESS" }, host);
  }
  assert.deepEqual(made, [], "no connection was made");
  assert.equal(await publicHost("8.8.8.8"), "8.8.8.8", "a public address is connected to as it is");
  assert.equal(await publicHost("127.0.0.1", true), "127.0.0.1", "a test copy's stand-in on this machine, only when asked");
});

test("the setup guide opens on every address whose servers are filled in, by the same domains", () => {
  const guides = emailPlugin.credentials.setup.filter((guide) => guide.filled);
  assert.deepEqual(guides.length, EMAIL_PRESETS.length);
  for (const preset of EMAIL_PRESETS) {
    const guide = guides.find((entry) => entry.domains.includes(preset.domains[0]));
    assert.ok(guide, `a guide for ${preset.provider}`);
    assert.deepEqual([...guide.domains].sort(), [...preset.domains].sort(), preset.provider);
  }
});
