import assert from "node:assert/strict";
import test from "node:test";
import { imapClient, smtpTransport } from "../../packages/account/src/server/mailServers.js";

// A person's Email account names its own IMAP and SMTP servers, so a server inside the network Mercbot runs in (this
// machine, a private range, a cloud's metadata address) is refused before any connection is made, as the product runs
// it: with its own name check (publicHost), the libraries' places taken by stand-ins that note being reached.
const INSIDE = ["127.0.0.1", "10.0.0.5", "169.254.169.254", "[::1]", "localhost"];
const settingsFor = (host) => ({
  username: "pat@shop.example",
  password: "app-password",
  imap: { host, port: 993 },
  smtp: { host, port: 465 }
});

test("an Email account whose IMAP or SMTP server is inside the network is refused, and nothing connects", async () => {
  const reached = [];
  class Client {
    constructor(options) {
      reached.push(["imap", options.host]);
    }

    async connect() {}
  }
  const createTransport = (options) => reached.push(["smtp", options.host]);
  const answers = [];
  for (const host of INSIDE) {
    for (const reach of [() => imapClient(settingsFor(host), { Client }), () => smtpTransport(settingsFor(host), { createTransport })]) {
      answers.push(await reach().then(() => "connected", (error) => error.code));
    }
  }
  assert.deepEqual([answers, reached], [Array(INSIDE.length * 2).fill("PRIVATE_ADDRESS"), []]);
});
