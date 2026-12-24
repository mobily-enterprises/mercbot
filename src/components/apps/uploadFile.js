import { appRequestHeaders, refreshAppCredentials } from "@jskit-ai/http-runtime/client";
import { serverUrl } from "@/components/mercbot/serverUrl.js";
import { csrfToken, tokenRefused } from "@/components/mercbot/httpClient.js";

// A file going up as a form (a record's file or picture field, D-130; a public form's, D-140), with the page's CSRF
// token (httpClient.js), read again and sent once more only if the server refused it. It goes through XMLHttpRequest,
// which tells how much has gone (fetch can't), so the field shows a percentage. Inside a phone app it carries the app's
// token instead of the cookie (http-runtime's appRequestHeaders), renewed once when the server answers 401.

/** The failure of an upload the person stopped (`signal` aborted): `cancelled`, in words of its own. */
const cancelled = () => Object.assign(new Error("Cancelled."), { cancelled: true });

/**
 * Sends `file` to `address` and answers the server's JSON. `onProgress(percent)` hears how much has gone up, 0 to 100,
 * and `signal` stops it (a Cancel), which throws "Cancelled." with `cancelled`. Refused, it throws an Error with the
 * server's words, its `status`, `code`, `details` (a failure's reference, `details.ref`) and `data`, as JSKIT's client
 * throws a refusal, so a screen says them by the same rule (accountApi.js saidByServer); `tooBig` is the words for a
 * 413 without them (a size limit met on the way). With no answer (the connection lost) its `status` is 0, as the
 * client's is, so the rule says Mercbot couldn't be reached.
 * @param {string} address
 * @param {File} file
 * @param {{ onProgress?: (percent: number) => void, tooBig?: string, signal?: AbortSignal | null }} [options]
 */
export async function uploadFile(address, file, { onProgress = () => {}, tooBig = "That file is too big to add.", signal = null } = {}) {
  if (signal?.aborted) throw cancelled();
  let answer = await send(address, file, { onProgress, signal, token: await csrfToken().catch(() => "") });
  if (tokenRefused(answer.status, answer.body)) answer = await send(address, file, { onProgress, signal, token: await csrfToken(true).catch(() => "") });
  if (answer.status === 401 && (await refreshAppCredentials())) answer = await send(address, file, { onProgress, signal, token: await csrfToken().catch(() => "") });
  const { status, body } = answer;
  if (status < 200 || status >= 300) {
    throw Object.assign(new Error(body.error || (status === 413 ? tooBig : "That file didn't upload.")), { status, code: body.code || null, details: body.details || null, data: body });
  }
  return body;
}

/** One sending of the form: the answer's status and JSON (an empty object when it has none). */
async function send(address, file, { onProgress, signal, token }) {
  if (signal?.aborted) throw cancelled();
  const form = new FormData();
  form.append("file", file, file.name);
  const appHeaders = await appRequestHeaders(serverUrl(address));
  const { status, text } = await new Promise((resolve, reject) => {
    // readable-check: allow no-raw-network - platform object: XMLHttpRequest tells how much of an upload has gone, which fetch can't (as uploads-image-web's uploads do), at the server address serverUrl() gives
    const sending = new XMLHttpRequest();
    const stop = () => sending.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const done = () => signal?.removeEventListener("abort", stop);
    sending.open("POST", serverUrl(address));
    // On the web the cookie signs it in; inside an app, the app's headers do, and no cookie goes.
    sending.withCredentials = Object.keys(appHeaders).length === 0;
    sending.setRequestHeader("csrf-token", token);
    for (const [name, value] of Object.entries(appHeaders)) sending.setRequestHeader(name, value);
    sending.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total) onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
    };
    sending.onload = () => {
      done();
      resolve({ status: sending.status, text: sending.responseText });
    };
    sending.onabort = () => {
      done();
      reject(cancelled());
    };
    // The browser's own words mean nothing to the person.
    sending.onerror = () => {
      done();
      reject(Object.assign(new Error("That file didn't upload: the connection was lost. Check it and try again."), { status: 0 }));
    };
    sending.send(form);
  });
  let body = {};
  try {
    body = JSON.parse(text || "{}");
  } catch {
    body = {};
  }
  return { status, body };
}
