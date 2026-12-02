import assert from "node:assert/strict";
import test from "node:test";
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
