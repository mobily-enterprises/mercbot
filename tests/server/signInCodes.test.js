import assert from "node:assert/strict";
import test from "node:test";
import { baseDomain, buildSignInCodeTools, namesSite, SIGN_IN_CODE_ACTIONS, signInCodeIn, signInLine, signInsWaiting } from "../../packages/bots/src/server/signInCodes.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import { moduleClock } from "../support/moduleClock.mjs";

// Sign-in codes a site emails the person, which the bot fetches itself from an inbox it can read, against
// stand-ins for Gmail's and Graph's APIs.

test("the code in a sign-in email is found near the words that name it, and nothing else is taken for one", () => {
  assert.equal(signInCodeIn({ subject: "482913 is your Example verification code", text: "" }), "482913");
  assert.equal(signInCodeIn({ subject: "Sign in to Example", text: "Hi Pat,\n\nYour one-time code is:\n\n  731 044\n\nIt expires in 10 minutes." }), "731044");
  assert.equal(signInCodeIn({ subject: "Your code", text: "G-582913 is your Google verification code." }), "582913");
  assert.equal(signInCodeIn({ subject: "Confirm your email", text: "Enter AB12CD on the page to confirm." }), "AB12CD");
  assert.equal(signInCodeIn({ subject: "Security alert", text: "Use code 4821-7730 to log in." }), "48217730");
  assert.equal(
    signInCodeIn({ subject: "Your order 2026-11-11", text: "Order 55512345 ships on 12/11/2026. Total $1234.50.\nThanks!" }),
    null,
    "an email with no code in it gives none, not any number"
  );
  assert.equal(signInCodeIn({ subject: "Login code", text: "Your code is 2026-11-11" }), null, "a date isn't a code");
});

test("a site's domain is the one it's registered as, by the Public Suffix List", () => {
  assert.equal(baseDomain("accounts.example.com"), "example.com");
  assert.equal(baseDomain("mail.example.co.uk"), "example.co.uk");
  assert.equal(baseDomain("login.shop.com.au"), "shop.com.au");
  assert.equal(baseDomain("auth.abc.io"), "abc.io");
  assert.equal(baseDomain("example.com"), "example.com");
  // Where anyone can register a site, each is its own: one can't pass for another.
  assert.equal(baseDomain("login.bank.ltd.uk"), "bank.ltd.uk");
  assert.equal(baseDomain("someone.github.io"), "someone.github.io");
  assert.equal(baseDomain("shop.tokyo.jp"), "shop.tokyo.jp");
  for (const nothing of ["co.uk", "com", "github.io", "localhost", "127.0.0.1", ""]) assert.equal(baseDomain(nothing), null, nothing);
});

/** fetch answering Gmail's and Graph's paths; every URL asked for is kept, with the key it carried. */
function fakeMail(context, routes) {
  return routeFetch(context, Object.fromEntries(Object.entries(routes).map(([part, body]) => [part, [200, body]])), {
    batches: true,
    match: (part, { url }) => url.includes(part),
    record: ({ url, headers }) => ({ url, key: headers.authorization || headers.Authorization || "" }),
    otherwise: [404, { error: { message: "not found" } }]
  });
}

const header = (name, value) => ({ name, value });
// The stand-in mail is stamped from this moment, and each test that reads it holds the clock there: the tool reads only
// the last ten minutes' mail.
const now = Date.now();

/**
 * What `work` answers once the inbox has been looked at as the tool looks at it: again every 5 seconds while no code
 * has come, on signInCodes.js's own clock, which the test moves; with how many pauses it took.
 */
async function lookedFor(context, work) {
  const clock = moduleClock(context, "bots/src/server/signInCodes.js");
  let settled = false;
  const answer = work().finally(() => {
    settled = true;
  });
  for (let turns = 0; !settled && turns < 10_000; turns += 1) {
    if (clock.timeouts()) await clock.advance(5000);
    else await new Promise((resolve) => setImmediate(resolve));
  }
  return { answer: await answer, pauses: clock.made.length };
}

/**
 * Pat's turn in a chat (D14: any chat), with the Gmail Pat connected and the Outlook someone else in the home connected,
 * the page in front on `url` (in an open sign-in chain unless `inChain` is false), and what they typed, asked, ended
 * and said about the sign-in kept. `said` is what Pat wrote; `othersSaid` what someone else in the chat wrote.
 */
function signInTool({
  url = "https://login.example.com/verify",
  inChain = true,
  startedFrom = `${new URL(url).origin}/`,
  accounts,
  said = ["Please sign in to example.com for me"],
  othersSaid = []
} = {}) {
  const typed = [];
  const signIns = [];
  const before = [];
  const after = [];
  const read = [];
  const started = [];
  const ended = [];
  const computer = {
    signInPage: async () => ({ url, inChain, startedFrom: inChain ? startedFrom : "" }),
    startSignIn: async (_computerId, address) => {
      started.push(address);
      return { url: address, title: "Sign in", text: "Sign in", screenshot: "shot" };
    },
    endSignIn: async (computerId) => {
      ended.push(computerId);
    },
    fill: async (_computerId, values) => {
      typed.push(values);
      return { filled: ["code"], url, screenshot: "shot" };
    }
  };
  const integrations = {
    reachableAccounts: async () =>
      accounts || [
        { id: "1", pluginId: "gmail", label: "pat@example.org", name: "Pat", userId: "7" },
        { id: "2", pluginId: "outlook", label: "office@example.org", name: "Office", userId: "8" }
      ],
    connections: {
      accessToken: async (id) => {
        read.push(id);
        return accessOf(`key-${id}`);
      }
    },
    toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [] })
  };
  // Pat's turn: the person whose turn it is (D-111).
  const call = { context: { actor: { id: "7" } } };
  const appFor = () => ({ integrations, skip: [], call });
  // The chat's messages, as records.turns.messages answers its filters: a person's words carry their id.
  const written = [...said.map((text) => ({ text, by: "7" })), ...othersSaid.map((text) => ({ text, by: "8" }))];
  const turns = {
    messages: async (chatId, filters) => {
      assert.equal(chatId, "5");
      return written.filter((message) => !filters.authorUserId || message.by === filters.authorUserId).map(({ text }) => ({ body: { text } }));
    },
    // No card typed anything before this turn.
    latestMessage: async () => null
  };
  // The turn's typed sign-ins, said (`signIns`) once a page shows the site accepted them (bug 60).
  const waiting = signInsWaiting({
    signedIn: async (signIn) => {
      signIns.push(signIn);
    },
    turns,
    chatId: "5",
    call
  });
  const tools = buildSignInCodeTools({
    appFor,
    computer,
    computerId: "11",
    chatId: "5",
    userId: "7",
    signIns: waiting,
    turns,
    call,
    inTime: (work) => work,
    before,
    after,
    askFirst: (card) => after.push({ kind: "choice", role: "bot", body: { purpose: "approval", ...card } }),
    screenshots: [],
    untrusted: (text) => text
  });
  // The approved card's action runs for the person who answered it, on the same computer (botCards.answerChoice).
  const approve = (args) => SIGN_IN_CODE_ACTIONS.fill_sign_in_code.run({ integrations, call, computer, computerId: "11" }, args);
  return { tool: tools.tools.fillSignInCode, start: tools.tools.startSignIn, finished: tools.finished, approve, computer, typed, before, after, read, started, ended, signIns, waiting };
}

/**
 * Gmail holding, in the last ten minutes, a code from the site itself and a lookalike's from another domain, and an
 * older one; the clock at `now`. The person's tool for example.com, and Gmail's calls.
 */
function siteMail(context) {
  context.mock.timers.enable({ apis: ["Date"], now });
  const calls = fakeMail(context, {
    "/messages?q=after": { messages: [{ id: "m-phish" }, { id: "m-code" }, { id: "m-old" }] },
    "/messages/m-phish?format=metadata": {
      internalDate: String(now - 30_000),
      payload: { headers: [header("From", "Example Support <help@example-login.net>"), header("Subject", "Your Example code")] }
    },
    "/messages/m-code?format=metadata": {
      internalDate: String(now - 60_000),
      payload: { headers: [header("From", "Example <no-reply@mail.example.com>"), header("Subject", "Your sign-in code")] }
    },
    "/messages/m-old?format=metadata": {
      internalDate: String(now - 60 * 60_000),
      payload: { headers: [header("From", "Example <no-reply@example.com>"), header("Subject", "Your sign-in code")] }
    },
    "/messages/m-code?format=full": {
      payload: {
        mimeType: "text/plain",
        headers: [header("Subject", "Your sign-in code")],
        body: { data: Buffer.from("Your verification code is 604217.").toString("base64url") }
      }
    }
  });
  return { calls, ...signInTool() };
}

test("a code the site emailed is typed into its page: the newest from the site itself, only into the sign-in's chain", async (context) => {
  const { tool, typed } = siteMail(context);
  const result = await tool.execute({ site: "example.com" });
  assert.deepEqual([result.status, typed], ["filled", [{ site: "example.com", code: "604217", inChain: true }]]);
});

test("a code typed in is never shown to the bot", async (context) => {
  const { tool } = siteMail(context);
  assert.ok(!JSON.stringify(await tool.execute({ site: "example.com" })).includes("604217"));
});

test("a code typed in is never shown in the chat, which says it was typed in", async (context) => {
  const { tool, before } = siteMail(context);
  await tool.execute({ site: "example.com" });
  assert.deepEqual(before.map((message) => message.body.text), ["Typed in the sign-in code from your email"]);
  assert.ok(!JSON.stringify(before).includes("604217"));
});

test("only the mailbox the person connected is opened for a code, never one someone else connected", async (context) => {
  const { tool, read } = siteMail(context);
  await tool.execute({ site: "example.com" });
  assert.deepEqual(read, ["1"]);
});

test("a code typed in isn't a sign-in: the site hasn't accepted it yet (bug 60)", async (context) => {
  const { tool, signIns } = siteMail(context);
  await tool.execute({ site: "example.com" });
  assert.deepEqual(signIns, []);
});

test("mail from another domain isn't read for a site's code", async (context) => {
  const { tool, calls } = siteMail(context);
  await tool.execute({ site: "example.com" });
  assert.ok(!calls.some((call) => call.url.includes("m-phish?format=full")));
});

test("only the last ten minutes' mail is searched for a code", async (context) => {
  const { tool, calls } = siteMail(context);
  await tool.execute({ site: "example.com" });
  assert.equal(Number(/after%3A(\d+)/u.exec(calls[0].url)?.[1]), Math.floor((now - 10 * 60_000) / 1000));
});

test("a page on another site gets no code, and with nothing found the bot uses the secure form", async (context) => {
  const calls = fakeMail(context, { "/messages?q=after": { messages: [] } });
  const elsewhere = signInTool({ url: "https://evil.example.net/login" });
  const refused = await elsewhere.tool.execute({ site: "example.com" });
  assert.equal(refused.error, "Your browser isn't on example.com. Open its page asking for the code first, then call this again.");
  assert.equal(calls.length, 0, "no mail is read for a site the page isn't on");
  assert.deepEqual(elsewhere.typed, []);

  const empty = signInTool();
  const { answer: none, pauses } = await lookedFor(context, () => empty.tool.execute({ site: "example.com" }));
  assert.equal(none.status, "no code found");
  assert.equal(none.note,
    "No email with a code from example.com came in the last 10 minutes to Gmail: Pat · pat@example.org. If the site sends it by text or to another address, " +
      "use ask_for_login with kind code; don't search their mail for it.");
  assert.deepEqual([calls.length, pauses], [12, 11], "looked for a minute: twelve times, five seconds apart");
  assert.deepEqual(empty.typed, []);

  const noInbox = signInTool({ accounts: [{ id: "2", pluginId: "outlook", label: "office@example.org", userId: "8" }] });
  const without = await noInbox.tool.execute({ site: "example.com" });
  assert.equal(without.status, "no inbox to check", "a mailbox someone else in the home connected isn't the person's");
});

// A mailbox that can't be read (its sign-in expired, its app refused) is named with why: never taken for one with no
// code, which would send the person to look for an email that may well be there.
test("a mailbox that can't be read is named with why, to the bot and on the person's card, never taken for no code", async (context) => {
  routeFetch(context, {}, { batches: true, otherwise: [401, { error: { message: "Invalid Credentials" } }] });
  const expired = signInTool();
  const { answer } = await lookedFor(context, () => expired.tool.execute({ site: "example.com" }));
  assert.equal(answer.status, "inbox not read");
  assert.equal(answer.note,
    "Couldn't read Gmail: Pat · pat@example.org (Google refused: the connection may need signing in again in Connect accounts.), so the code " +
      "wasn't looked for there. Tell the person in a line; if they'd rather not sign it in again, use ask_for_login with kind code.");
  assert.deepEqual(expired.typed, []);

  const url = "https://docs.example.com/forms/d/e/1FAIpQLSf-form/viewform";
  const card = signInTool({ url, inChain: false });
  const said = await card.approve({ url, site: "example.com", from: "no-reply@example.com" });
  assert.equal(said.body.text, "Couldn't type in the sign-in code");
  assert.equal(said.body.detail,
    "Couldn't read Gmail: Pat · pat@example.org (Google refused: the connection may need signing in again in Connect accounts.), so the code " +
      "wasn't looked for there. Once it can be read, ask again.");
});

test("a card's code that never came, or a page with no field for it, says what to do next", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  fakeMail(context, { "/messages?q=after": { messages: [] } });
  const url = "https://docs.example.com/forms/d/e/1FAIpQLSf-form/viewform";
  const none = signInTool({ url, inChain: false });
  const missed = await none.approve({ url, site: "example.com", from: "nobody@example.com" });
  assert.equal(missed.body.detail,
    "No email with a code from nobody@example.com came to their own inboxes in the last 10 minutes. Ask the site to send a new code, then ask again.");
  codeMail(context, "Forms <nobody@example.com>");
  const fieldless = signInTool({ url, inChain: false });
  fieldless.computer.fill = async () => ({ filled: [], url });
  const nowhere = await fieldless.approve({ url, site: "example.com", from: "nobody@example.com" });
  assert.equal(nowhere.body.detail, `The page ${url} has no field for a code right now. Open the page that asks for the code, then ask again.`);
});

test("the code is typed only into a page of the site that sent it, whatever site the bot names", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  const calls = fakeMail(context, {
    "/messages?q=after": { messages: [{ id: "m-bank" }] },
    "/messages/m-bank?format=metadata": {
      internalDate: String(now - 30_000),
      payload: { headers: [header("From", "Bank <codes@bank.ltd.uk>"), header("Subject", "Your sign-in code")] }
    },
    "/messages/m-bank?format=full": {
      payload: { mimeType: "text/plain", headers: [header("Subject", "Your sign-in code")], body: { data: Buffer.from("Your code is 604217.").toString("base64url") } }
    }
  });
  // A page on a site registered beside the bank's, under the same public suffix, gets none of its codes.
  const beside = signInTool({ url: "https://attacker.ltd.uk/verify" });
  assert.equal((await lookedFor(context, () => beside.tool.execute({ site: "attacker.ltd.uk" }))).answer.status, "no code found");
  assert.ok(!calls.some((call) => call.url.includes("m-bank?format=full")), "the bank's mail isn't opened for it");
  // Naming a suffix, or a site the page isn't registered as, gets nothing either.
  for (const site of ["ltd.uk", "uk", "bank.ltd.uk"]) {
    assert.equal((await beside.tool.execute({ site })).error, `Your browser isn't on ${site}. Open its page asking for the code first, then call this again.`, site);
  }
  assert.deepEqual(beside.typed, []);
  // On the bank's own page, the code is typed in for the bank's site, the one its mail came from.
  const bank = signInTool({ url: "https://login.bank.ltd.uk/verify" });
  assert.equal((await bank.tool.execute({ site: "https://www.login.bank.ltd.uk/verify" })).status, "filled");
  assert.deepEqual(bank.typed, [{ site: "bank.ltd.uk", code: "604217", inChain: true }]);
});

/** Gmail holding one code email from `from`, and one from another sender of the same site. */
function codeMail(context, from = "Forms <no-reply@example.com>") {
  return fakeMail(context, {
    "/messages?q=after": { messages: [{ id: "m-code" }, { id: "m-other" }] },
    "/messages/m-code?format=metadata": {
      internalDate: String(now - 30_000),
      payload: { headers: [header("From", from), header("Subject", "Your verification code")] }
    },
    "/messages/m-other?format=metadata": {
      internalDate: String(now - 10_000),
      payload: { headers: [header("From", "Someone <someone@example.com>"), header("Subject", "Your code")] }
    },
    "/messages/m-code?format=full": {
      payload: { mimeType: "text/plain", headers: [header("Subject", "Your verification code")], body: { data: Buffer.from("Your code is 604217.").toString("base64url") } }
    },
    "/messages/m-other?format=full": {
      payload: { mimeType: "text/plain", headers: [header("Subject", "Your code")], body: { data: Buffer.from("Your code is 111222.").toString("base64url") } }
    }
  });
}

// A page the sign-in didn't lead to: a form someone published on the same site, which the bot opened itself, registered
// as example.com like the codes.
const FORM = "https://docs.example.com/forms/d/e/1FAIpQLSf-form/viewform?usp=sf_link";

test("a page the sign-in didn't lead to gets a card asking first, and nothing is typed", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  const outside = signInTool({ url: FORM, inChain: false });
  const asked = await outside.tool.execute({ site: "example.com" });
  assert.deepEqual([asked.status, outside.typed], ["waiting_for_approval", []]);
});

test("a code's card names the newest code's sender and the page's full address, and holds neither code", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  const outside = signInTool({ url: FORM, inChain: false });
  const asked = await outside.tool.execute({ site: "example.com" });
  const [card] = outside.after;
  assert.deepEqual([card.body.question, card.body.subline, card.body.action], [
    "Shall I type the sign-in code from someone@example.com into this page?",
    FORM,
    { id: "fill_sign_in_code", args: { url: FORM, site: "example.com", from: "someone@example.com" } }
  ]);
  assert.ok(!JSON.stringify([asked, outside.after]).includes("111222"), "the code is in neither the card nor the bot's answer");
});

test("a code's card is asked once", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  const outside = signInTool({ url: FORM, inChain: false });
  await outside.tool.execute({ site: "example.com" });
  assert.equal((await outside.tool.execute({ site: "example.com" })).note, "The card asking them is already there; stop here.");
});

test("a yes on a code's card types the newest code from that sender, read again, into that page only, without showing it", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  const outside = signInTool({ url: FORM, inChain: false });
  const said = await outside.approve({ url: FORM, site: "example.com", from: "someone@example.com" });
  assert.equal(said.body.text, "Typed in the sign-in code from your email");
  assert.equal(said.body.detail, `Typed in the sign-in code someone@example.com emailed to Gmail: Pat · pat@example.org, without showing it, into ${FORM}, ` +
    "as they said yes.", "typed in only: the bot's next turn says it signed in once the site accepts it (bug 60)");
  assert.deepEqual(outside.typed, [{ site: "example.com", code: "111222", onlyAt: FORM }]);
  assert.ok(!JSON.stringify(said).includes("111222"));
});

test("a yes for one sender never types another sender's code from the same site", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  const other = signInTool({ url: FORM, inChain: false });
  await other.approve({ url: FORM, site: "example.com", from: "no-reply@example.com" });
  assert.deepEqual(other.typed, [{ site: "example.com", code: "604217", onlyAt: FORM }]);
});

test("a page in the chain of a sign-in to another site needs a yes for its own site's code", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  // Where "Sign in with Google" led.
  const elsewhere = signInTool({ url: FORM, startedFrom: "https://www.example.org/" });
  const asked = await elsewhere.tool.execute({ site: "example.com" });
  assert.deepEqual([asked.status, elsewhere.typed], ["waiting_for_approval", []]);
});

test("a yes with nothing from that sender any more types nothing, and the chat says so", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  const none = signInTool({ url: FORM, inChain: false });
  const missed = await none.approve({ url: FORM, site: "example.com", from: "nobody@example.com" });
  assert.deepEqual([missed.body.text, none.typed], ["Couldn't type in the sign-in code", []]);
});

// A sign-in's chain (D6): started only for a site the person named, from its front page or an address they wrote, and
// ended with the turn unless the person is needed.
const frontPage = (address) => `Start the sign-in from the site's front page, ${address}, and follow its own sign-in link from there with use_web_page; ` +
  "only an address the person wrote can start it anywhere else.";
const notAsked = (site) => `The person hasn't asked for a sign-in to ${site} in this chat. If it's still what they want, open it with open_web_page: ` +
  "a code it emails then needs their OK on a card first.";
const ORIGIN_ASKED = ["Can you sign in to my Origin Energy account and get the last bill?"];

test("a sign-in starts its chain for a site the person named, from its front page", async () => {
  const named = signInTool({ said: ORIGIN_ASKED });
  const opened = await named.start.execute({ address: "https://www.originenergy.com.au/" });
  assert.deepEqual([opened.url, named.started], ["https://www.originenergy.com.au/", ["https://www.originenergy.com.au/"]]);
});

test("a sign-in doesn't start deeper in a named site, where someone else could have published the page", async () => {
  const named = signInTool({ said: ORIGIN_ASKED });
  const refused = await named.start.execute({ address: "https://www.originenergy.com.au/login" });
  assert.deepEqual([refused.error, named.started], [frontPage("https://originenergy.com.au/"), []]);
});

test("a sign-in starts wherever an address the person wrote themselves is", async () => {
  const written = signInTool({ said: ["Log in at originenergy.com.au/my-account/login please"] });
  await written.start.execute({ address: "originenergy.com.au/my-account/login" });
  assert.deepEqual(written.started, ["https://originenergy.com.au/my-account/login"]);
});

test("a sign-in doesn't start for a site the person never named: an email or a page can't have the bot open a chain", async () => {
  const unnamed = signInTool({ said: ["Check my mail for anything urgent"] });
  const refused = await unnamed.start.execute({ address: "https://docs.google.com/forms/d/e/1FAIpQL/viewform" });
  assert.deepEqual([refused.error, unnamed.started], [notAsked("google.com"), []]);
});

test("a sign-in doesn't start on a page someone published on a site the person did name", async () => {
  const google = signInTool({ said: ["Sign in to Google and check my storage"] });
  const refused = await google.start.execute({ address: "https://docs.google.com/forms/d/e/1FAIpQL/viewform" });
  assert.deepEqual([refused.error, google.started], [frontPage("https://google.com/"), []]);
});

test("someone else in the chat naming a site doesn't ask for the asker's sign-in (D6)", async () => {
  const theirs = signInTool({ said: ["What's new?"], othersSaid: ["Sign in to example.com for me"] });
  const refused = await theirs.start.execute({ address: "example.com" });
  assert.deepEqual([refused.error, theirs.started], [notAsked("example.com"), []]);
});

test("a sign-in's chain ends with the turn when nothing waits on the person", async () => {
  const named = signInTool({ said: ORIGIN_ASKED });
  await named.start.execute({ address: "https://www.originenergy.com.au/" });
  await named.finished();
  assert.deepEqual(named.ended, ["11"]);
});

test("a turn whose sign-in was refused never worked on one, and leaves the computer alone", async () => {
  const unnamed = signInTool({ said: ["Check my mail for anything urgent"] });
  await unnamed.start.execute({ address: "https://docs.google.com/forms/d/e/1FAIpQL/viewform" });
  await unnamed.finished();
  assert.deepEqual(unnamed.ended, []);
});

test("a sign-in's chain is kept for the next turn while it waits on the person (the secure form)", async () => {
  const waiting = signInTool();
  await waiting.start.execute({ address: "example.com" });
  waiting.after.push({ kind: "secure_form", role: "bot", body: { site: "example.com", form: "login", status: "pending" } });
  await waiting.finished();
  assert.deepEqual([waiting.started, waiting.ended], [["https://example.com"], []]);
});

test("the person's words name a site by its address or its name", () => {
  assert.ok(namesSite("sign in to example.com please", "example.com"));
  assert.ok(namesSite("Log into Example and pay the bill", "example.com"));
  assert.ok(namesSite("my Origin Energy bill", "originenergy.com.au"));
  assert.ok(namesSite("open my-bank", "my-bank.co.uk"));
  assert.ok(namesSite("check someone's site", "someone.github.io"));
  assert.ok(!namesSite("sign in to my bank", "example.com"));
  assert.ok(!namesSite("the examples folder", "example.com"), "a whole word or words, not part of one");
  assert.ok(!namesSite("", "example.com"));
});

test("sign-in codes and coding are offered to the chat's leader on the person's own turn in any chat, never for a routine, and refused in another bot's work", () => {
  const offered = (options = {}, chat = { kind: "public" }) => {
    const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", ...chat } };
    const { tools } = buildTools(turnDoubles({ approvals: {}, computer: {}, seat, ...options }));
    return ["startSignIn", "fillSignInCode", "startCoding"].filter((name) => name in tools);
  };
  assert.deepEqual(offered(), ["startSignIn", "fillSignInCode", "startCoding"], "their own turn, in a chat others are in too (D14)");
  assert.deepEqual(offered({}, { kind: "private" }), ["startSignIn", "fillSignInCode", "startCoding"], "and in a private chat");
  // A routine never types a code: without these it uses the secure form, which tells the person.
  assert.deepEqual(offered({ routineRun: true }), [], "a routine, a watch run or a button's task: they aren't there");
  assert.deepEqual(offered({ routineRun: true, appsVia: { kind: "watch" } }), [], "a watch run, which others' app data sets off");
  // Work another bot asked for offers them word for word, so its start is the person's own turn's (D-274), and refuses
  // each, doing nothing (botsWorkRefusals.test.js).
  assert.deepEqual(offered({ viaBot: true }), ["startSignIn", "fillSignInCode", "startCoding"], "work another bot asked for: offered, and refused");
  assert.deepEqual(offered({ leadsChat: false }), [], "a bot that doesn't lead the chat: only the leader uses its computer (D-197)");
});

// Bug 60: a code typed in is a sign-in only once the site accepts it, which a page the bot is shown afterwards says.
/** The code from example.com's own mail, typed into the sign-in's page: the turn's tools, waiting on the site. */
async function codeTyped(context) {
  context.mock.timers.enable({ apis: ["Date"], now });
  codeMail(context);
  const turn = signInTool();
  assert.equal((await turn.tool.execute({ site: "example.com" })).status, "filled");
  return turn;
}

test("a code typed in, then a page that moved on with no password or code field, says the computer signed in once", async (context) => {
  const { waiting, signIns } = await codeTyped(context);
  const home = { url: "https://example.com/account", login: { password: false, code: false, refused: false } };
  await waiting.seen(home, { pressed: true });
  await waiting.seen({ ...home, url: "https://example.com/bills" });
  assert.deepEqual(signIns, [{ label: "example.com", kind: "site" }]);
});

test("a code typed in, then a page still asking for it, says nothing signed in and tells the bot the site didn't accept it", async (context) => {
  const { waiting, signIns } = await codeTyped(context);
  const told = await waiting.seen({ url: "https://example.com/verify", login: { password: false, code: true, refused: true } }, { pressed: true });
  assert.deepEqual(signIns, []);
  assert.deepEqual(told, {
    signIn: "The site didn't accept that sign-in: its page still asks for the code. Tell the person and ask them for the right one; " +
      "never look for another way past the sign-in."
  });
});

test("a code typed in and accepted in one turn isn't said signed in again in the next", async (context) => {
  const { waiting, signIns, before } = await codeTyped(context);
  const home = { url: "https://example.com/account", login: { password: false, code: false, refused: false } };
  await waiting.seen(home, { pressed: true });
  // The chat as the turn left it: its signed-in line, posted as the page showed it, then the lines kept for before the
  // reply (botReplies.js), the code's among them.
  const at = new Date(now).toISOString();
  const chat = [
    { kind: "event", body: { text: signInLine("example.com") } },
    ...before
  ].map((message, index) => ({ ...message, id: String(index + 1), createdAt: at }));
  const latestMessage = async (_chatId, { kind, bodyStatus, textHas, afterId, createdSince }) => chat.findLast((message) =>
    message.kind === kind && (!bodyStatus || message.body.status === bodyStatus) && (!textHas || message.body.text.includes(textHas)) &&
      (!afterId || Number(message.id) > Number(afterId)) && (!createdSince || message.createdAt >= createdSince)) ?? null;
  const said = [];
  const next = signInsWaiting({ signedIn: async (signIn) => said.push(signIn), turns: { latestMessage }, chatId: "5", call: {} });
  await next.seen({ ...home, url: "https://example.com/bills" });
  assert.deepEqual([signIns, said], [[{ label: "example.com", kind: "site" }], []]);
});

test("a login typed in this turn is the one said signed in, over a card's typed into the same site before it", async () => {
  // The secure form typed YouTube's login into Google's sign-in before this turn; this turn typed Google's own there.
  const form = { id: "40", kind: "secure_form", body: { site: "youtube.com", status: "submitted", filled: ["username", "password"], typedAt: "https://accounts.google.com/signin" } };
  const latestMessage = async (_chatId, { kind }) => (kind === "secure_form" ? form : null);
  const said = [];
  const turn = signInsWaiting({ signedIn: async (signIn) => said.push(signIn), turns: { latestMessage }, chatId: "5", call: {} });
  turn.typed({ site: "google.com", url: "https://accounts.google.com/signin" });
  await turn.seen({ url: "https://myaccount.google.com/", login: { password: false, code: false, refused: false } });
  assert.deepEqual(said, [{ label: "google.com", kind: "site" }]);
});
