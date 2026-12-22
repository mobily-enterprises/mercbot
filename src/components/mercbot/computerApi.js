import { openStream } from "./eventStream.js";
import { httpClient as client } from "./httpClient.js";
import { onScopeDispose, ref, watch } from "vue";
import { homePath } from "./homeApi.js";
import { serverAddress } from "./serverAddress.js";

// A chat's computer (D14, D16, D-197): wake it, stream its screen, send the person's input, and a person taking it over
// and handing it back. Each chat has one computer, which its leader bot uses; its id is the chat's.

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
  // | null, off: { userId, at } | null }: what's signed in on it, the person who has taken it over, if anyone, and who
  // turned it off from the app, if anyone (then nothing wakes it by itself).
  status: (chatId) => client.request(at(chatId, "")),
  // A person's Turn on; `{ auto: true }` is a screen's own wake, which a computer a person turned off refuses (it stays
  // off, and the answer says so). Its status.
  wake: (chatId, { auto = false } = {}) => client.request(at(chatId, "/wake"), { method: "POST", body: auto ? { auto: true } : {} }),
  // A person's Turn off: it goes to sleep, marked turned off by them. Refused while someone else is using it (409
  // computer_driven). Its status.
  sleep: (chatId) => post(chatId, "/sleep"),
  ticket: (chatId) => post(chatId, "/ticket"),
  // A fresh start for this computer alone, by the person who started its chat (a direct chat's person) or the home's
  // owners and admins; anyone else is refused (403 computer_reset_forbidden): its status.
  reset: (chatId) => post(chatId, "/reset"),
  // A person's Retry of the computer's start `start` (D-280), under way past its time or failed: taken once across
  // servers (409 computer_start_retried when another took it), then started again. Its status.
  retry: (chatId, start) => client.request(at(chatId, "/retry"), { method: "POST", body: { start: String(start) } }),
  // A person takes the computer over from its leader (or from another person), and no bot acts on it until it's handed
  // back (D16); each posts a line in the chat and answers { messages, control }. Handing back twice is no harm.
  takeOver: (chatId) => post(chatId, "/take-over"),
  handBack: (chatId) => post(chatId, "/hand-back"),
  // The person in control's paste (D-282): `{ text }` goes into the computer's browser exactly when its page has the
  // focus ({ inserted: true, messages }); else nothing is done ({ inserted: false }) and the page types it, asking first
  // with `{ text, typed: true }`. Refused to anyone else (409 computer_not_in_control) and over the caps (400
  // computer_paste_too_long); `messages` is the chat's line.
  paste: (chatId, body) => client.request(at(chatId, "/paste"), { method: "POST", body })
};

// Every screenshot is from the computer of the chat it was taken in.
export const screenshotUrl = (chatId, name) => serverAddress(at(chatId, `/screenshots/${encodeURIComponent(name)}`));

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

// How many times in a row a computer's stream that has never answered is opened again at once, each with a fresh ticket,
// before the live view says it couldn't connect, with Retry (D-280).
export const STREAM_TRIES = 6;

/**
 * Live state, address and start (D-280) of a chat's computer while `active` is true. The screen is VNC. Its stream is
 * JSKIT's (openEventStream): one that drops once it has answered, or that the browser gives up on (a proxy's 502 while a
 * server starts, say), opens again by itself, a second later and longer each time, while the screen is still shown
 * (D-15). One that hasn't answered yet (its ticket refused, as when it's given on one server and the stream lands on
 * another) is opened again at once with a fresh ticket, up to STREAM_TRIES times in all, `link` saying so
 * ({ status: "connecting" | "open" | "refused", attempt }); then it stops, refused, until `reconnect()`. `heard` says
 * whether anything has said the computer's state yet: its stream, or an answer the view was given (`learned`, its
 * wake's), which counts only until the stream has spoken, as the stream is newer.
 * @param {import("vue").Ref<string>} chatIdRef The chat whose computer it is.
 * @param {import("vue").Ref<boolean>} activeRef Whether the screen is shown.
 */
export function useComputerStream(chatIdRef, activeRef) {
  const state = ref("asleep");
  const url = ref("");
  const error = ref("");
  const start = ref(null);
  // Who turned it off from the app, `{ userId, at }`, or null.
  const off = ref(null);
  const heard = ref(false);
  const link = ref({ status: "connecting", attempt: 1 });
  let source = null;
  let spoken = false;
  // The computer the state is of: another chat's starts asleep until its stream says, never as the last one was.
  let shown = "";

  function close() {
    source?.close();
    source = null;
  }

  function told(data) {
    state.value = data.state;
    url.value = data.url || url.value;
    error.value = data.error || "";
    start.value = data.start ?? null;
    off.value = data.off ?? null;
    heard.value = true;
  }

  function dropped(chatId) {
    if (spoken) return;
    const attempt = link.value.attempt + 1;
    if (attempt > STREAM_TRIES) {
      close();
      link.value = { status: "refused", attempt: STREAM_TRIES };
      return;
    }
    link.value = { status: "connecting", attempt };
    connect(chatId);
  }

  function connect(chatId) {
    close();
    source = openStream(at(chatId, "/stream"), {
      state: (event) => {
        spoken = true;
        link.value = { status: "open", attempt: link.value.attempt };
        told(JSON.parse(event.data));
      },
      url: (event) => { url.value = JSON.parse(event.data).url; }
    }, { dropped: () => dropped(chatId) });
  }

  function open(chatId) {
    if (chatId !== shown) {
      shown = chatId;
      state.value = "asleep";
      url.value = "";
      error.value = "";
      start.value = null;
      off.value = null;
      heard.value = false;
    }
    spoken = false;
    link.value = { status: "connecting", attempt: 1 };
    connect(chatId);
  }

  watch([() => computerKey(chatIdRef.value), activeRef], ([key, active]) => {
    if (key && active) open(key);
    else close();
  }, { immediate: true });

  onScopeDispose(close);
  return {
    state,
    url,
    error,
    start,
    off,
    heard,
    link,
    /** The computer's status as an answer gave it (a wake's, a Retry's): taken only while the stream hasn't spoken. */
    learned(status) {
      if (!spoken && status?.state) told(status);
    },
    /** Opens a refused stream again, its tries counted afresh. */
    reconnect() {
      const key = computerKey(chatIdRef.value);
      if (key && activeRef.value) open(key);
    }
  };
}
