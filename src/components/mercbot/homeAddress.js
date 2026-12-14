// A home's address, /w/<slug> (D-295): chosen when the home is made, and never changed. JSKIT keeps a workspace's slug
// as its workspaceDirectoryService's toSlugPart makes it (lowercase letters, digits and single hyphens, at most 48
// characters), so the address a person types is shown, and sent, in that form: what they see is what JSKIT keeps.

/** The longest address JSKIT keeps for a workspace. */
export const HOME_SLUG_MAX = 48;

/**
 * `typed` as JSKIT keeps a slug: lowercase, every run of other characters one hyphen, none at either end, at most
 * HOME_SLUG_MAX characters. "" when nothing in it can be kept.
 * @param {string} typed
 */
export function toHomeSlug(typed) {
  return String(typed || "").trim().toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, HOME_SLUG_MAX)
    .replace(/-+$/u, "");
}

/**
 * What stops `slug` being a new home's address, said in place: "" when it may be asked for. One of the person's own
 * homes at it is refused before the home is made, since JSKIT would quietly add "-2".
 * @param {string} slug as toHomeSlug makes it
 * @param {Array<{ slug: string }>} homes the person's homes
 */
export function homeSlugProblem(slug, homes) {
  if (!slug) return "A home needs a web address: use letters or numbers.";
  return homes.some((home) => home.slug === slug) ? "You already have a home at this web address." : "";
}

/** Said in place when another home, anyone's, has the address asked for. */
export const ADDRESS_TAKEN = "Another home has this web address: choose another.";

/** Where every home's web address starts on this copy, as people read it: its host and /w/, without https://. */
export const homeAddressStart = () => `${globalThis.location?.host || ""}/w/`;
