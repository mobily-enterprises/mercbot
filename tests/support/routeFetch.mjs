// An outside service's API as a test's stand-in for `fetch` (Google's, Graph's, GitHub's, Sedna's, a model
// provider's): a table of routes, each request answered by the first route that matches it and kept, so a test asserts
// what Mercbot asked and what it did with the answers. It's installed with node:test's mock (`context.mock.method`),
// which puts the real fetch back when the test ends (installFetch, which a test's one-off stand-in uses too). A request
// no route matches is refused, naming it.
import { withGmailBatches } from "./gmailBatch.mjs";

const METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD) /u;

/**
 * One request as the stand-in sees it.
 * @typedef {{ method: string, url: string, body: unknown, headers: Record<string, string>, options: RequestInit }} StandInRequest
 */

/**
 * What a route or `otherwise` answers: `[status, body, headers?]` (a string body as it is, none for 204 or null, any
 * other as JSON), a Response, or a function of the request's URL and the request that answers either.
 * @typedef {[number, unknown, Record<string, string>?] | Response | ((url: URL, request: StandInRequest) => unknown)} Answer
 */

/**
 * Whether `pattern` ("METHOD part" or "part") matches: the method, when it names one, and the part anywhere in the
 * address.
 * @param {string} pattern
 * @param {StandInRequest} request
 */
export function routeMatches(pattern, request) {
  const method = METHOD.exec(pattern)?.[1];
  const part = method ? pattern.slice(method.length + 1) : pattern;
  return (!method || method === request.method) && request.url.includes(part);
}

/** The refusal of a request no route answers: a 404 whose message names it. */
export const noRoute = (url, request) => [404, { error: { message: `No stand-in route answers ${request.method} ${request.url}.` } }];

/** The Response `answer` stands for. */
async function responseOf(answer, request, headers) {
  const answered = typeof answer === "function" ? await answer(new URL(request.url), request) : answer;
  if (answered instanceof Response) return answered;
  if (!Array.isArray(answered)) throw new Error(`The stand-in's answer to ${request.method} ${request.url} is not [status, body] or a Response.`);
  const [status, body, own = {}] = answered;
  const text = status === 204 || body === null || body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { ...headers, ...own } });
}

/**
 * Puts a stand-in for `fetch` in place for the test: each request is answered by the first of `routes` that matches it
 * (`match`, routeMatches unless given), else by `otherwise`, and kept in the list answered as `record` makes it.
 * @param {{ mock: { method: Function } }} context the test's (node:test), which puts the real fetch back when it ends
 * @param {Record<string, Answer>} [routes]
 * @param {object} [options]
 * @param {Answer} [options.otherwise] the answer when no route matches (noRoute: a 404 naming the request)
 * @param {(request: StandInRequest) => unknown} [options.record] what is kept of each request (the request)
 * @param {(pattern: string, request: StandInRequest) => boolean} [options.match]
 * @param {Record<string, string>} [options.headers] every answer's headers, below a route's own
 * @param {boolean} [options.batches] answer Gmail's batches too, each part asked of the routes (withGmailBatches)
 * @returns {unknown[] & { batches?: number }} the requests, as kept; with `batches`, how many batches were sent
 */
export function routeFetch(context, routes = {}, { otherwise = noRoute, record = (request) => request, match = routeMatches, headers = {}, batches = false } = {}) {
  const calls = [];
  const answer = async (url, options = {}) => {
    const request = { method: String(options.method || "GET").toUpperCase(), url: String(url), body: options.body, headers: options.headers ?? {}, options };
    calls.push(record(request));
    const route = Object.entries(routes).find(([pattern]) => match(pattern, request));
    return responseOf(route ? route[1] : otherwise, request, headers);
  };
  const fetch = batches ? withGmailBatches(answer) : answer;
  installFetch(context, fetch);
  if (batches) Object.defineProperty(calls, "batches", { get: () => fetch.batches });
  return calls;
}

// The fetch mock each test put in place. node:test puts a test's mocks back in the order they were made, so a second
// mock of fetch in one test would be put back last, over the real fetch, and outlive the test: a second stand-in in a
// test takes the first one's place instead.
const installed = new WeakMap();

/**
 * Puts `fetch` in place of the real one until the test ends: the test's own mock of fetch, made the first time.
 * @param {{ mock: { method: Function } }} context
 * @param {(url: unknown, options?: RequestInit) => Promise<Response>} fetch
 * @returns {Function & { mock: object }} the test's mock of fetch
 */
export function installFetch(context, fetch) {
  const mocked = installed.get(context.mock);
  // Still in place: a tracker whose mocks were put back (mock.restoreAll()) makes a new one.
  if (mocked && globalThis.fetch === mocked) {
    mocked.mock.mockImplementation(fetch);
    return mocked;
  }
  installed.set(context.mock, context.mock.method(globalThis, "fetch", fetch));
  return installed.get(context.mock);
}
