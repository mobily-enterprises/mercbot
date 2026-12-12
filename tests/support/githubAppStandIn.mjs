// A copy's GitHub App (D-128, packages/integrations/src/server/githubApp.js) for the tests that make one: its
// settings, with a key pair made once for the test file (no key is kept in the repository), and GitHub's API as a
// stand-in for the app's own fetch. No request leaves the test's process.
import { generateKeyPairSync } from "node:crypto";
import { createGithubApp } from "../../packages/integrations/src/server/githubApp.js";

export const GITHUB_API = "https://api.github.test";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
/** The app's private key, PEM (PKCS #8), and the public key that checks its proofs, PEM (SPKI). */
export const PEM = pair.privateKey.export({ type: "pkcs8", format: "pem" });
export const PUBLIC_KEY = pair.publicKey.export({ type: "spki", format: "pem" });

/** A copy's settings with its GitHub App, at a public address. */
export const GITHUB_APP_ENV = Object.freeze({
  APP_PUBLIC_URL: "https://mercbot.example",
  GITHUB_APP_ID: "1234567",
  GITHUB_APP_SLUG: "my-mercbot",
  GITHUB_APP_PRIVATE_KEY: PEM
});

/**
 * One request to GitHub as the stand-in keeps it by default: its method, its path with its query, the authorization it
 * was sent with, and its JSON body.
 * @typedef {{ method: string, path: string, authorization: string, body: unknown }} GithubRequest
 */

/**
 * GitHub's API as `routes` answers it: `[status, body]` (or a function of the request answering it) by "METHOD path?query",
 * else by "METHOD path", else `otherwise`. Every request is kept in `calls`, as `record` makes it from the request and its
 * URL. `app` is the GitHub App on it (GITHUB_APP_ENV), `fetch` the stand-in itself.
 * @param {Record<string, [number, unknown] | ((request: GithubRequest) => [number, unknown])>} routes
 * @param {{ otherwise?: [number, unknown], record?: (request: GithubRequest, url: URL) => unknown }} [options]
 */
export function githubAppApi(routes, { otherwise = [404, { message: "Not Found" }], record = (request) => request } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const address = new URL(String(url));
    const method = init.method || "GET";
    const request = { method, path: `${address.pathname}${address.search}`, authorization: init.headers?.authorization || "", body: init.body ? JSON.parse(init.body) : null };
    calls.push(record(request, address));
    const answer = routes[`${method} ${address.pathname}${address.search}`] ?? routes[`${method} ${address.pathname}`] ?? otherwise;
    const [status, body] = typeof answer === "function" ? answer(request) : answer;
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  };
  return { calls, fetch, app: createGithubApp({ env: GITHUB_APP_ENV, api: GITHUB_API, fetch }) };
}
