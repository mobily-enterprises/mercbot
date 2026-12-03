import { createHttpClient } from "@jskit-ai/http-runtime/client";
import { AUTH_PATHS } from "@jskit-ai/auth-core/shared/authPaths";
import { onBeforeUnmount, ref, watch } from "vue";
import { homePath } from "./homeApi.js";

// A chat's computer (D14, D16, D-197): wake it, stream its screen, send the person's input, and a person taking it over
// and handing it back. Each chat has one computer, which its leader bot uses; its id is the chat's.
const client = createHttpClient({ credentials: "include", csrf: { sessionPath: AUTH_PATHS.SESSION } });

const at = (chatId, path) => homePath(`/chats/${encodeURIComponent(chatId)}/computer${path}`);
/**
 * Which computer a chat id names, as a string: two ids name the same one when their keys are equal, a number or a
 * string. A screen follows the key, so a fresh copy of the same id doesn't start it over.
 * @param {string | number | null | undefined} chatId
 */
export const computerKey = (chatId) => (chatId == null || chatId === "" ? "" : String(chatId));
const post = (chatId, path) => client.request(at(chatId, path), { method: "POST", body: {} });

export const computerApi = {
  // { state, url, error, signIns: [{ label, kind: "site" | "coding" | "sedna", since }], control: { userId, name, since }
  // | null }: what's signed in on it, and the person who has taken it over, if anyone.
  status: (chatId) => client.request(at(chatId, "")),
  wake: (chatId) => post(chatId, "/wake"),
  ticket: (chatId) => post(chatId, "/ticket"),
  // A fresh start for this computer alone, by the person who started its chat (a direct chat's person) or the home's
  // owners and admins; anyone else is refused (403 computer_reset_forbidden): its status.
  reset: (chatId) => post(chatId, "/reset"),
  // A person takes the computer over from its leader (or from another person), and no bot acts on it until it's handed
  // back (D16); each posts a line in the chat and answers { messages, control }. Handing back twice is no harm.
  takeOver: (chatId) => post(chatId, "/take-over"),
  handBack: (chatId) => post(chatId, "/hand-back")
};

// Every screenshot is from the computer of the chat it was taken in.
export const screenshotUrl = (chatId, name) => at(chatId, `/screenshots/${encodeURIComponent(name)}`);

/**
 * What a live view does when its computer's state changes from `previous` to `current`: a wake that ended asleep with
 * its reason (`error`) failed ("failed", shown with Try again); a computer that stopped while shown (it slept, or its
 * server went) is woken again ("wake"), unless a failure is already showing (`failing`); anything else is nothing ("").
 */
export function afterStateChange(previous, current, error, failing) {
  if (current !== "asleep" || !previous || previous === "asleep") return "";
  if (previous === "waking" && error) return "failed";
  return failing ? "" : "wake";
}

// How long a live stream the browser gave up on waits before it's opened again. The browser reconnects by itself when
// a stream just ends (a server draining hands its pages to another, D-15); it gives up when the answer isn't a stream
// (a proxy's 502 while a server starts, say), and the screen would then keep its last state for good.
export const STREAM_RETRY_MS = 5000;

/**
 * Live state and address of a chat's computer while `active` is true. The screen is VNC. A stream the browser gave up
 * on is opened again after STREAM_RETRY_MS, while the screen is still shown.
 * @param {import("vue").Ref<string>} chatIdRef The chat whose computer it is.
 * @param {import("vue").Ref<boolean>} activeRef Whether the screen is shown.
 */
export function useComputerStream(chatIdRef, activeRef) {
  const state = ref("asleep");
  const url = ref("");
  const error = ref("");
  let source = null;
  let retry = null;
  // The computer the state is of: another chat's starts asleep until its stream says, never as the last one was.
  let shown = "";

  function close() {
    clearTimeout(retry);
    retry = null;
    source?.close();
    source = null;
  }

  function open(chatId) {
    close();
    if (chatId !== shown) {
      shown = chatId;
      state.value = "asleep";
      url.value = "";
      error.value = "";
    }
    source = new EventSource(at(chatId, "/stream"));
    source.addEventListener("state", (event) => {
      const data = JSON.parse(event.data);
      state.value = data.state;
      url.value = data.url || url.value;
      error.value = data.error || "";
    });
    source.addEventListener("url", (event) => { url.value = JSON.parse(event.data).url; });
    const opened = source;
    // EventSource.CLOSED (2): the browser won't try again by itself.
    source.addEventListener("error", () => {
      if (source !== opened || opened.readyState !== 2 || retry) return;
      retry = setTimeout(() => {
        retry = null;
        if (source === opened) open(chatId);
      }, STREAM_RETRY_MS);
    });
  }

  watch([() => computerKey(chatIdRef.value), activeRef], ([key, active]) => {
    if (key && active) open(key);
    else close();
  }, { immediate: true });

  onBeforeUnmount(close);
  return { state, url, error };
}
