import assert from "node:assert/strict";
import test from "node:test";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { isOnSite, siteName } from "../../packages/computer/src/server/webPage.js";

// A login or a code is typed only into a page on the site it's for (computerManager.js fillOnPage): the same site as
// the vault matches a login to (vaultLogins.js), its host or the domain it's registered as, never a mere suffix.

const at = (url) => ({ url: () => url });
const onSite = (url, site) => isOnSite(at(url), siteName(site));

test("a page on the site's own host, or on any host of the domain it's registered as, is on the site", () => {
  assert.equal(onSite("https://www.example.com/login", "example.com"), true);
  assert.equal(onSite("https://login.example.com/", "https://www.example.com/"), true);
  assert.equal(onSite("https://example.com/", "accounts.example.com"), true);
  assert.equal(onSite("https://auth.example.co.uk/", "shop.example.co.uk"), true);
  assert.equal(onSite("http://192.168.1.1/admin", "192.168.1.1"), true);
  assert.equal(onSite("http://router/", "router"), true);
});

test("a site that is only a public suffix matches no page under it", () => {
  assert.equal(onSite("https://evil.com/login", "com"), false);
  assert.equal(onSite("https://evil.co.uk/login", "co.uk"), false);
  assert.equal(onSite("https://evil.github.io/", "github.io"), false);
});

test("sites under another owner's private suffix are different sites", () => {
  assert.equal(onSite("https://bob.github.io/", "alice.github.io"), false);
  assert.equal(onSite("https://github.io/", "alice.github.io"), false);
});

test("a page with no host is on no site, even one named with a trailing dot", () => {
  assert.equal(onSite("about:blank", "example.com."), false);
  assert.equal(onSite("data:text/html,<form>", "example.com."), false);
  assert.equal(onSite("about:blank", "example.com"), false);
});

test("a host that only ends with the site's name isn't on it", () => {
  assert.equal(onSite("https://notexample.com/", "example.com"), false);
  assert.equal(onSite("https://example.com.evil.net/", "example.com"), false);
});

test("any page is on the site when no site is named", () => {
  assert.equal(onSite("https://anything.example/", ""), true);
});

// A site the vault keeps with its port (a router's or a NAS's address, "http://192.168.1.1:8080") is the one its login
// is found for (vaultLogins.js keeps the port on both sides), so the page at that address and port is on it too.
test("a page at the address and port a site names is on it, as the vault finds the site's login", () => {
  assert.equal(onSite("http://192.168.1.1:8080/login", "http://192.168.1.1:8080"), true);
  assert.equal(onSite("http://nas:5000/", "nas:5000"), true);
  assert.equal(onSite("http://192.168.1.1:9090/login", "192.168.1.1:8080"), false, "another port of the address is another site");
});

/**
 * A login form's fields as Puppeteer hands them to a fill (webPage.js loginFields): a username and a password box, each
 * keeping what is typed into it as a page's input does; `typed` is what each box holds once the fill is done, and
 * `disposed` is told when the fill lets go of them, just before it waits for the page to take what was typed.
 */
function loginForm(disposed) {
  const typed = {};
  const box = (name) => {
    typed[name] = "";
    return {
      click: async () => {},
      press: async (key) => {
        if (key === "Backspace") typed[name] = "";
      },
      type: async (text) => {
        typed[name] += text;
      },
      evaluate: async (script, wanted) => script({ value: typed[name] }, wanted)
    };
  };
  const boxes = { username: box("username"), password: box("password") };
  const handle = {
    getProperty: async (name) => ({ asElement: () => boxes[name] || null }),
    dispose: async () => disposed()
  };
  return { typed, handle };
}

/** A tab as Puppeteer gives it, at `url`, in front: enough for a wake and a fill to read where it is and type its login. */
function standInTab(url, form = null) {
  const target = { opener: () => null };
  return {
    url: () => url,
    evaluateHandle: async () => form.handle,
    screenshot: async () => Buffer.from("a drawn page"),
    target: () => target,
    on: () => {},
    once: () => {},
    mainFrame: () => null,
    isClosed: () => false,
    evaluateOnNewDocument: async () => {},
    evaluate: async (script) => (typeof script === "function" ? 2 : undefined),
    createCDPSession: async () => ({
      on: () => {},
      send: async (method) => {
        if (method === "Page.getFrameTree") return { frameTree: { frame: { id: url, url } } };
        if (method === "Page.getNavigationHistory") return { currentIndex: 0, entries: [{ url }] };
        return {};
      },
      detach: async () => {}
    }),
    bringToFront: async () => {},
    close: async () => {},
    goto: async () => {},
    reload: async () => {}
  };
}

/**
 * A computer manager whose Chrome, once awake, has one tab open at `url` (a stand-in Chrome, as Stagehand needs AI), with
 * `form` on it when given (loginForm); its pictures are kept as "picture.jpg".
 */
function computerAt(url, form = null) {
  const tab = standInTab(url, form);
  const pptr = {
    pages: async () => [tab],
    newPage: async () => standInTab("about:blank"),
    on: () => {},
    target: () => ({ createCDPSession: async () => ({ send: async () => ({ cookies: [] }) }) }),
    close: async () => {},
    disconnect: () => {}
  };
  return createComputerManager({
    env: {},
    changed: () => {},
    store: async () => "picture.jpg",
    state: { save: async () => {} },
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    browser: async () => null,
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: () => false },
    withTime: (_computerId, start) => start(),
    noted: () => {},
    startBrowser: async (computer) => {
      computer.profile = `/data/computers/bot-${computer.computerId}`;
      return { cdpUrl: "ws://browser", extensionCdpUrl: "ws://inside", saved: { cookies: [], url } };
    },
    libraries: async () => ({
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      Stagehand: { create: async () => ({ close: async () => {} }) },
      puppeteer: { connect: async () => pptr }
    })
  });
}

// The two reasons a fill types nothing are refusals with their own code (409), in words a person can read on the form
// they filled in (botCards.js shows only these); anything else that goes wrong is the computer's own failure.
test("a fill on a page that isn't on the site types nothing, and is refused as a 409 that names the site", async (context) => {
  const manager = computerAt("https://shop.example/orders");
  context.after(() => manager.shutdown());
  await assert.rejects(manager.fill("5", { site: "bank.example", username: "pat", password: "s3cret!" }), {
    statusCode: 409,
    code: "computer_page_off_site",
    message: "The page open on the computer isn't on bank.example."
  });
});

test("a code for a page that has moved on since types nothing, and is refused as a 409 that says so", async (context) => {
  const manager = computerAt("https://bank.example/home");
  context.after(() => manager.shutdown());
  await assert.rejects(manager.fill("5", { site: "bank.example", code: "123456", onlyAt: "https://bank.example/verify" }), {
    statusCode: 409,
    code: "computer_page_moved_on",
    message: "The page has moved on since, so nothing was typed."
  });
});

// A login for a public site is typed only into its https page (2026-12-06): on plain http it would cross the internet
// readable. A router's, a NAS's or an intranet name's own page has no https of its own, so it still takes one.
test("a login for a public site isn't typed into its plain http page: refused as a 409 that says it goes only into its https page", async (context) => {
  const manager = computerAt("http://www.bank.com/login");
  context.after(() => manager.shutdown());
  await assert.rejects(manager.fill("5", { site: "bank.com", username: "pat", password: "s3cret!" }), {
    statusCode: 409,
    code: "computer_page_not_secure",
    message: "The page open on the computer is plain http, so nothing was typed: a login for a public site goes only into its https page."
  });
});

test("a login for a private address or an intranet name is still typed into its http page", async (context) => {
  // The fill types each key with a person's pause after it, of at most 120 ms (D-310), then waits 300 ms for the page to
  // take what was typed: on a clock the test moves, a key's pause at a time until the fields are let go, then 300 ms.
  context.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [url, site] of [["http://192.168.1.1/admin", "192.168.1.1"], ["http://nas.local:5000/", "nas.local:5000"], ["http://router/", "router"], ["http://localhost:8080/", "localhost:8080"]]) {
    let letGo;
    const typedAll = new Promise((resolve) => {
      letGo = resolve;
    });
    const form = loginForm(letGo);
    const manager = computerAt(url, form);
    context.after(() => manager.shutdown());
    const filling = manager.fill("5", { site, username: "admin", password: "s3cret!" });
    // A fill that is refused never lets go of fields: its refusal ends the wait.
    let typed = false;
    Promise.race([typedAll, filling]).finally(() => (typed = true)).catch(() => {});
    for (await new Promise((resolve) => setImmediate(resolve)); !typed; await new Promise((resolve) => setImmediate(resolve))) {
      context.mock.timers.tick(120);
    }
    context.mock.timers.tick(300);
    assert.deepEqual(await filling, { filled: ["username", "password"], url, screenshot: "picture.jpg" }, url);
    assert.deepEqual(form.typed, { username: "admin", password: "s3cret!" }, url);
  }
});
