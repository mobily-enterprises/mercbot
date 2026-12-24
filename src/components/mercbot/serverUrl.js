import { serverUrl as jskitServerUrl } from "@jskit-ai/http-web/client";

// The address for one of the server's paths, as http-web's serverUrl gives it (the path itself on the web, the
// server's address joined to it inside a phone app), refusing as it does any path that doesn't stay on the server.
// http-web takes any text starting with one "/" as a server path, but a browser reads a "\" as a "/" and drops tabs
// and line breaks, so "/\elsewhere.example/x" (or "/\t/elsewhere.example/x") is another host's address, joined to the
// server or not: inside a phone app it would carry the person's sign-in token there (requestsStayOnServer.vitest.js).
// Every request, link and picture of Mercbot's takes its server address from here, never from http-web directly.

/** A stand-in server to join a path to: a path that stays on the server keeps this origin. */
const PROBE = "https://server.invalid";

/**
 * The URL to call for a path on the app's own server, or the server's own whole address.
 * @param {string} path a server path such as "/api/things?page=2"
 * @returns {string}
 */
export function serverUrl(path) {
  const text = String(path || "");
  if (text.startsWith("/") && new URL(text, PROBE).origin !== PROBE) {
    throw new TypeError(`serverUrl() takes a server path starting with "/", not ${JSON.stringify(text)}.`);
  }
  return jskitServerUrl(text);
}
