// Gmail's batch endpoint as a stand-in answers it (googleApi.js `batchCalls`): a multipart request of Gmail calls (GET,
// or a POST with no body), each part answered by `answer(path, method)` as `[status, body]`, all in one multipart answer,
// each part named as Gmail names it (`<response-…>` for the part asked as `<…>`). A test's fetch stand-in hands it the
// requests sent to GMAIL_BATCH, or is wrapped by withGmailBatches, which answers each part from the stand-in itself.

export const GMAIL_BATCH = "https://gmail.googleapis.com/batch/gmail/v1";

/**
 * The calls a batch request makes, in order, each with its part's name.
 * @param {string} body the request's multipart body
 * @returns {Array<{ name: string, method: string, path: string }>}
 */
export function batchParts(body) {
  const boundary = /^--([^\r\n]+)/u.exec(String(body))?.[1];
  return String(body).split(`--${boundary}`).flatMap((part) => {
    const name = /content-id:\s*<([^>]+)>/iu.exec(part)?.[1];
    const [, method, path] = /^(GET|POST|PUT|PATCH|DELETE)\s+(\S+)/mu.exec(part) || [];
    return name && path ? [{ name, method, path }] : [];
  });
}

/**
 * Gmail's answer to one batch request.
 * @param {RequestInit} options the batch request's
 * @param {(path: string, method: string) => [number, object] | Promise<[number, object]>} answer
 */
export async function gmailBatch(options, answer) {
  const boundary = "batch_standin";
  const parts = [];
  for (const { name, method, path } of batchParts(options.body)) {
    const [status, body] = await answer(path, method);
    parts.push(`--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <response-${name}>\r\n\r\n` +
      `HTTP/1.1 ${status} ${status < 300 ? "OK" : "Error"}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(body ?? {})}\r\n`);
  }
  return new Response(`${parts.join("")}--${boundary}--\r\n`, { status: 200, headers: { "content-type": `multipart/mixed; boundary=${boundary}` } });
}

/**
 * A test's fetch stand-in that also answers Gmail's batches: each part is asked of the stand-in itself, at Gmail's own
 * address with the part's method and the batch's key, so it answers, and keeps, a batched call as it would the call
 * alone. `batches` counts the batch requests.
 * @param {(url: string, options?: RequestInit) => Promise<Response>} standIn
 * @returns {((url: string, options?: RequestInit) => Promise<Response>) & { batches: number }}
 */
export function withGmailBatches(standIn) {
  const fetch = async (url, options = {}) => {
    if (String(url) !== GMAIL_BATCH) return standIn(url, options);
    fetch.batches += 1;
    return gmailBatch(options, async (path, method) => {
      const answer = await standIn(`https://gmail.googleapis.com${path}`, { method, headers: { authorization: options.headers?.authorization } });
      const text = await answer.text();
      if (!text) return [answer.status, {}];
      // Gmail answers each call with JSON: a stand-in that answers otherwise is wrong, and says so here rather than
      // reaching the product as an empty answer.
      try {
        return [answer.status, JSON.parse(text)];
      } catch {
        throw new Error(`The stand-in answered ${method} ${path} with ${answer.status} and something that isn't JSON: ${text.slice(0, 200)}`);
      }
    });
  };
  fetch.batches = 0;
  return fetch;
}
