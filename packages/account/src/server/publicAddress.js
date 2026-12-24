import { lookup as dnsLookup } from "node:dns";
import { lookup as dnsLookupEvery } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { Readable } from "node:stream";

// What Mercbot's own outside requests may reach: public internet addresses only, never the private
// network it runs in (a cloud's metadata address, a database, another server). Scripts' web calls
// (apps webAccess.js), pages' copied files (files pageFiles.js), the general connector's requests to
// apps (integrations connector.js, through `publicFetch`) and the websites people set up who don't run
// the copy (websites s3Site.js and answerCheck.js) check the address actually connected to, through
// `publicLookup`, so a name can't be switched to a private address after a check. A refusal's error has
// the code PRIVATE_ADDRESS. It refuses what the bots' commands' gateway refuses (files gateway.js, D-126): the private,
// reserved and documentation ranges, and this machine's own addresses.

/** The refusal of an address that isn't on the public internet. */
const refusal = (host) => Object.assign(new Error(`${host} is a private network address`), { code: "PRIVATE_ADDRESS" });
const PRIVATE = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3]
]) {
  PRIVATE.addSubnet(address, prefix, "ipv4");
}
// ::/96 holds :: and ::1 and the IPv4-compatible addresses (::a.b.c.d, deprecated), and 2002::/16 the 6to4 ones: both
// carry an IPv4 address that could be one inside the network; fec0::/10 is the deprecated site-local range, which some
// networks still route. Kept the same as the gateway's list (gateway.js, D-126).
for (const [address, prefix] of [
  ["::", 96],
  ["2002::", 16],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48]
]) {
  PRIVATE.addSubnet(address, prefix, "ipv6");
}
for (const entry of Object.values(networkInterfaces()).flat()) {
  if (entry?.address) PRIVATE.addAddress(entry.address.replace(/%.*$/u, ""), entry.family === "IPv6" ? "ipv6" : "ipv4");
}

/**
 * Whether an address is not on the public internet (or isn't an address at all).
 * @param {string} address
 * @returns {boolean}
 */
export function isPrivateAddress(address) {
  // An IPv4 address written as IPv6, as ::ffff:127.0.0.1 or, as a URL gives it, ::ffff:7f00:1.
  const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/iu.exec(address);
  if (mapped) {
    const [high, low] = [mapped[2], mapped[3]].map((part) => Number.parseInt(part, 16));
    return isPrivateAddress(mapped[1] || [high >> 8, high & 255, low >> 8, low & 255].join("."));
  }
  const family = isIP(address);
  return !family || PRIVATE.check(address, family === 6 ? "ipv6" : "ipv4");
}

/**
 * A DNS lookup for node's http and https requests that refuses names leading to a private address.
 * `insecure` (tests only) lets them through.
 * @param {boolean} [insecure]
 */
export function publicLookup(insecure = false) {
  return (hostname, options, callback) => dnsLookup(hostname, options, (error, address, family) => {
    if (error) return callback(error);
    const addresses = Array.isArray(address) ? address : [{ address, family }];
    const blocked = addresses.find((entry) => isPrivateAddress(entry.address));
    if (blocked && !insecure) return callback(refusal(hostname));
    return callback(null, address, family);
  });
}

/**
 * The public address to connect a socket to for `host` (a mail server's IMAP or SMTP, which fetch doesn't reach): every
 * address the name has must be public, so it can't point inside some of the time; the caller connects to the address
 * answered, giving the name as TLS's servername, so the certificate is still checked against it. `insecure` (tests
 * only) lets a stand-in on this machine through.
 * @param {string} host
 * @param {boolean} [insecure]
 * @returns {Promise<string>}
 */
export async function publicHost(host, insecure = false) {
  const name = String(host).replace(/^\[|\]$/gu, "");
  const found = isIP(name) ? [{ address: name }] : await dnsLookupEvery(name, { all: true }).catch(() => []);
  if (!found.length) throw Object.assign(new Error(`${host} couldn't be found`), { code: "HOST_NOT_FOUND" });
  if (!insecure && found.some((entry) => isPrivateAddress(entry.address))) throw refusal(host);
  return found[0].address;
}

/**
 * fetch for addresses that could be anywhere: a request reaches only a public internet address, never the private
 * network Mercbot runs in (a cloud's metadata address, a database, another server). The address actually connected to
 * is checked, whether written as one (10.0.0.1, [::1]) or found by name, on each request and so on each redirect, which
 * it never follows itself. `insecure` (tests only) lets a stand-in on this machine through.
 * @param {boolean} [insecure]
 * @returns {typeof fetch}
 */
export function publicFetch(insecure = false) {
  const lookup = publicLookup(insecure);
  return async (address, { method = "GET", headers, body = null, signal } = {}) => {
    const url = new URL(address);
    const host = url.hostname.replace(/^\[|\]$/gu, "");
    if (!insecure && isIP(host) && isPrivateAddress(host)) throw refusal(host);
    const payload = body === null ? null : String(body);
    const sent = Object.fromEntries(new Headers(headers));
    if (payload !== null) sent["content-length"] = String(Buffer.byteLength(payload));
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    return new Promise((resolve, reject) => {
      const request = send(url, { method, headers: sent, lookup, signal }, (response) => {
        try {
          const [raw, answer] = [response.rawHeaders, new Headers()];
          for (let index = 0; index < raw.length; index += 2) answer.append(raw[index], raw[index + 1]);
          const empty = [204, 205, 304].includes(response.statusCode);
          resolve(new Response(empty ? null : Readable.toWeb(response), { status: response.statusCode, headers: answer }));
          if (empty) response.resume();
        } catch (error) {
          // An answer fetch can't hold (a status above 599, a header it refuses).
          response.destroy();
          reject(error);
        }
      });
      request.on("error", (error) => reject(signal?.aborted ? signal.reason : error));
      request.end(payload ?? undefined);
    });
  };
}
