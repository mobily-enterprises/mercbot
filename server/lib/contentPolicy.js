// The sources a copy built on Mercbot adds to the pages' content policy (D-266): an https origin each, such as a human
// check's ("https://challenges.cloudflare.com"), allowed to run its scripts and show its frames on Mercbot's pages, and
// an API the page's scripts call ("https://api.example.com"), allowed in connect-src.

const KINDS = Object.freeze({
  scriptAndFrameSources: "https://challenges.cloudflare.com",
  connectSources: "https://api.example.com"
});
const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/u;

/**
 * `sources` when each is an https origin and nothing more (no path, wildcard, credentials or keyword), else a refusal
 * naming the setting and how to write one.
 * @param {keyof typeof KINDS} kind
 * @param {unknown} sources
 */
function httpsOrigins(kind, sources) {
  const where = `config/extensions.js contentPolicy.${kind}`;
  const example = KINDS[kind];
  if (!Array.isArray(sources)) throw new Error(`${where} must be a list of https origins, such as ["${example}"].`);
  return sources.map((source) => {
    const refused = new Error(
      `${where} can't hold ${JSON.stringify(source)}: give each source as an https origin and nothing more, such as ` +
      `"${example}" (no path, wildcard or keyword such as 'unsafe-inline').`
    );
    if (typeof source !== "string" || source.includes("*") || !URL.canParse(source)) throw refused;
    const url = new URL(source);
    // A host is letters, digits, dashes and dots, as a content policy's host source is: a ";" or "," a URL allows there
    // would end the directive or the policy and start one of its own.
    if (url.protocol !== "https:" || url.origin !== source || !HOST.test(url.hostname)) throw refused;
    return source;
  });
}

/**
 * Mercbot's `securityHeaders` (config/server.js) with a copy's sources added to its content policy: `scriptAndFrameSources`
 * to its script-src and as its frame-src beside its own pages ('self', which frame-src otherwise takes from
 * default-src), `connectSources` to its connect-src beside 'self'; the same headers when there are none.
 * @param {{ contentSecurityPolicy: { mode: string, directives: Record<string, string[]> } }} securityHeaders
 * @param {{ scriptAndFrameSources?: unknown, connectSources?: unknown }} contentPolicy
 */
export function withContentSources(securityHeaders, { scriptAndFrameSources = [], connectSources = [] } = {}) {
  const scripts = httpsOrigins("scriptAndFrameSources", scriptAndFrameSources);
  const connects = httpsOrigins("connectSources", connectSources);
  const { directives } = securityHeaders.contentSecurityPolicy;
  return {
    ...securityHeaders,
    contentSecurityPolicy: {
      ...securityHeaders.contentSecurityPolicy,
      directives: {
        ...directives,
        ...(scripts.length ? { "script-src": [...directives["script-src"], ...scripts], "frame-src": ["'self'", ...scripts] } : {}),
        ...(connects.length ? { "connect-src": ["'self'", ...connects] } : {})
      }
    }
  };
}
