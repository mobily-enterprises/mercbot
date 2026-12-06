// The sources a copy built on Mercbot adds to the pages' content policy (D-266): an https origin each, such as a human
// check's ("https://challenges.cloudflare.com"), allowed to run its scripts and show its frames on Mercbot's pages.

const WHERE = "config/extensions.js contentPolicy.scriptAndFrameSources";
const EXAMPLE = "https://challenges.cloudflare.com";
const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/u;

/**
 * `source` when it is an https origin and nothing more (no path, wildcard, credentials or keyword), else a refusal
 * naming how to write one.
 * @param {unknown} source
 */
function httpsOrigin(source) {
  const refused = new Error(
    `${WHERE} can't hold ${JSON.stringify(source)}: give each source as an https origin and nothing more, such as ` +
    `"${EXAMPLE}" (no path, wildcard or keyword such as 'unsafe-inline').`
  );
  if (typeof source !== "string" || source.includes("*") || !URL.canParse(source)) throw refused;
  const url = new URL(source);
  // A host is letters, digits, dashes and dots, as a content policy's host source is: a ";" or "," a URL allows there
  // would end the directive or the policy and start one of its own.
  if (url.protocol !== "https:" || url.origin !== source || !HOST.test(url.hostname)) throw refused;
  return source;
}

/**
 * Mercbot's `securityHeaders` (config/server.js) with `sources` added to its content policy's script-src and as its
 * frame-src beside its own pages ('self', which frame-src otherwise takes from default-src); the same headers when
 * there are none.
 * @param {{ contentSecurityPolicy: { mode: string, directives: Record<string, string[]> } }} securityHeaders
 * @param {unknown} sources
 */
export function withScriptAndFrameSources(securityHeaders, sources) {
  if (!Array.isArray(sources)) throw new Error(`${WHERE} must be a list of https origins, such as ["${EXAMPLE}"].`);
  const added = sources.map(httpsOrigin);
  if (added.length === 0) return securityHeaders;
  const { directives } = securityHeaders.contentSecurityPolicy;
  return {
    ...securityHeaders,
    contentSecurityPolicy: {
      ...securityHeaders.contentSecurityPolicy,
      directives: { ...directives, "script-src": [...directives["script-src"], ...added], "frame-src": ["'self'", ...added] }
    }
  };
}
