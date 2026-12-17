import crypto from "node:crypto";

// The Vault's fingerprints (D-263, second amendment of 2026-12-16): what a bot posts is blanked of every login's
// password and secret's value in its home's Vault without opening any of them. Each value is kept, beside its sealed
// copy, as a keyed fingerprint (HMAC-SHA256 under a key derived from its home's own Vault key, D-264, never the value
// or a plain hash of it), its length, and a keyed rolling tag (a polynomial hash mod 2^31-1 whose base is derived from
// the same key). A text is blanked by sliding a window of each length the home's values have over it: the window's tag
// is rolled on in a few arithmetic steps, and only a window whose tag is one of the home's has its HMAC computed and
// matched. So the work follows the text's length times the number of distinct lengths, never the Vault's size, and the
// HMACs are those of the windows that are, or almost surely are, a value. Without the home's key the fingerprints and
// tags tell nothing, so a copy of the database alone lets no one test guesses against them.

/** Values shorter than this are never blanked: too many ordinary words would go with them (D-263). */
export const BLANKED_FROM = 4;

/** What a blanked value is replaced with (D-263). */
const BLANKED = "•••";

/** The rolling tag's modulus, 2^31-1: every step stays within a double's exact integers. */
const MODULUS = 2147483647;

/** `base ** power` mod MODULUS. */
function powerOf(base, power) {
  let result = 1;
  for (let step = 0; step < power; step += 1) result = (result * base) % MODULUS;
  return result;
}

/**
 * A home's keyed fingerprints (D-263): the HMAC key and the rolling tag's base, both derived from the home's own Vault
 * key (D-264) and never stored. `fingerprint` is a value's HMAC, base64.
 * @param {Buffer} homeKey
 */
export function fingerprintsUnder(homeKey) {
  const hmacKey = Buffer.from(crypto.hkdfSync("sha256", homeKey, Buffer.alloc(0), "mercbot vault fingerprint", 32));
  const baseBytes = Buffer.from(crypto.hkdfSync("sha256", homeKey, Buffer.alloc(0), "mercbot vault fingerprint tag", 4));
  // A base above every UTF-16 code unit and below 2^21, so a tag times the base stays below 2^52.
  const base = 65537 + (baseBytes.readUInt32BE(0) % (2 ** 21 - 65537));
  return Object.freeze({
    base,
    /** @param {string} value */
    fingerprint: (value) => crypto.createHmac("sha256", hmacKey).update(value, "utf16le").digest("base64")
  });
}

/** A value's rolling tag under `base`: its UTF-16 code units as a polynomial mod MODULUS. */
function tagOf(value, base) {
  let tag = 0;
  for (let unit = 0; unit < value.length; unit += 1) tag = (tag * base + value.charCodeAt(unit)) % MODULUS;
  return tag;
}

/**
 * What the home keeps of a value so it can be blanked (D-263): its length, rolling tag and fingerprint; null for a value
 * too short to be blanked.
 * @param {string} value exactly as it is sealed (case and all)
 * @param {ReturnType<typeof fingerprintsUnder>} keyed
 * @returns {{ length: number, tag: number, fingerprint: string } | null}
 */
export function fingerprintOf(value, keyed) {
  const text = String(value ?? "");
  if (text.length < BLANKED_FROM) return null;
  return { length: text.length, tag: tagOf(text, keyed.base), fingerprint: keyed.fingerprint(text) };
}

/**
 * A blanker over the home's fingerprints (D-263): each place a text holds one of the values is replaced with "•••",
 * overlapping places as one. The text's windows of each distinct length are rolled over once; a window's HMAC is
 * computed only when its tag is one of the home's.
 * @param {Array<{ length: number, tag: number, fingerprint: string }>} prints
 * @param {ReturnType<typeof fingerprintsUnder>} keyed
 * @returns {(text: string) => string}
 */
export function blankerOf(prints, keyed) {
  /** @type {Map<number, Set<number>>} the tags of each length */
  const tags = new Map();
  const known = new Set();
  for (const { length, tag, fingerprint } of prints) {
    if (length < BLANKED_FROM) continue;
    if (!tags.has(length)) tags.set(length, new Set());
    tags.get(length).add(tag);
    known.add(fingerprint);
  }
  const lengths = [...tags.keys()].map((length) => ({ length, tags: tags.get(length), leading: powerOf(keyed.base, length - 1) }));
  const { base } = keyed;
  return (text) => {
    const value = String(text ?? "");
    /** @type {Array<[number, number]>} */
    const found = [];
    for (const { length, tags: wanted, leading } of lengths) {
      if (length > value.length) continue;
      let tag = tagOf(value.slice(0, length), base);
      for (let start = 0; ; start += 1) {
        if (wanted.has(tag) && known.has(keyed.fingerprint(value.slice(start, start + length)))) found.push([start, start + length]);
        const next = start + length;
        if (next >= value.length) break;
        const out = (value.charCodeAt(start) * leading) % MODULUS;
        tag = (((tag - out + MODULUS) % MODULUS) * base + value.charCodeAt(next)) % MODULUS;
      }
    }
    if (!found.length) return value;
    found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    let blanked = "";
    let from = 0;
    let open = null;
    for (const [start, end] of found) {
      if (open && start < open[1]) {
        open[1] = Math.max(open[1], end);
        continue;
      }
      if (open) {
        blanked += BLANKED;
        from = open[1];
      }
      blanked += value.slice(from, start);
      open = [start, end];
    }
    return blanked + BLANKED + value.slice(open[1]);
  };
}
