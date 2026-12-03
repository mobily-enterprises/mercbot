import { DEFAULT_RETRYABLE_CSRF_ERROR_CODES, createHttpClient } from "@jskit-ai/http-runtime/client";
import { AUTH_PATHS } from "@jskit-ai/auth-core/shared/authPaths";

// One HTTP client for Mercbot's own API clients (src/components/mercbot/*Api.js, apps/appsApi.js, templatesApi.js), so a
// page reads its CSRF token from the session once, not once for each of them, and an upload sent by fetch or
// XMLHttpRequest (a chat's files, a record's file field) takes the same token rather than reading the session for each
// file (Speed pass). JSKIT's client keeps the token, reads it again when the server refuses it, and asks once for
// requests that need it together.
export const httpClient = createHttpClient({ credentials: "include", csrf: { sessionPath: AUTH_PATHS.SESSION } });

/**
 * The page's CSRF token for an upload, read from the session the first time; `fresh` reads it again, after the server
 * refused the one the page had.
 * @param {boolean} [fresh]
 * @returns {Promise<string>}
 */
export const csrfToken = (fresh = false) => httpClient.ensureCsrfToken(fresh).then((token) => String(token || ""));

const REFUSED_TOKEN = new Set(DEFAULT_RETRYABLE_CSRF_ERROR_CODES);

/**
 * Whether an upload's answer is the server refusing its CSRF token (a session renewed since it was read), so it goes
 * again once with a fresh one, as JSKIT's client does for its own requests.
 * @param {number} status
 * @param {any} body the answer's JSON
 */
export const tokenRefused = (status, body) =>
  Number(status) === 403 && REFUSED_TOKEN.has(String(body?.details?.code || body?.code || "").toUpperCase());
